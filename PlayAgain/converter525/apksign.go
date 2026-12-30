package main

import (
	"bytes"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/asn1"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"io"
	"math/big"
	"os"
	"sort"
	"strings"
	"unicode/utf8"
)

const (
	apkSigV2SchemeID  = 0x7109871a
	apkSigVerityPadID = 0x42726577
	apkSigV2AlgRSA256 = 0x0103 // RSASSA-PKCS1-v1_5 with SHA-256
	apkSigChunkSize   = 1048576
	apkSigBlockMagic  = "APK Sig Block 42"
)

var (
	oidPKCS7SignedData = asn1.ObjectIdentifier{1, 2, 840, 113549, 1, 7, 2}
	oidPKCS7Data       = asn1.ObjectIdentifier{1, 2, 840, 113549, 1, 7, 1}
	oidSHA256          = asn1.ObjectIdentifier{2, 16, 840, 1, 101, 3, 4, 2, 1}
	oidRSAEncryption   = asn1.ObjectIdentifier{1, 2, 840, 113549, 1, 1, 1}
)

type SigningCredentials struct {
	Cert    *x509.Certificate
	PrivKey *rsa.PrivateKey
}

func LoadSigningCredentials(certDER, keyPKCS8DER []byte) (*SigningCredentials, error) {
	cert, err := x509.ParseCertificate(certDER)
	if err != nil {
		return nil, fmt.Errorf("解析签名证书失败: %w", err)
	}
	keyAny, err := x509.ParsePKCS8PrivateKey(keyPKCS8DER)
	if err != nil {
		return nil, fmt.Errorf("解析签名私钥失败: %w", err)
	}
	rsaKey, ok := keyAny.(*rsa.PrivateKey)
	if !ok {
		return nil, fmt.Errorf("签名私钥不是 RSA 类型")
	}
	return &SigningCredentials{Cert: cert, PrivKey: rsaKey}, nil
}

// writeManifestLine writes "key: val\r\n" wrapped at 72 UTF-8 bytes per JAR Manifest spec.
func writeManifestLine(buf *bytes.Buffer, key, val string) {
	line := key + ": " + val
	first := true
	for len(line) > 0 {
		limit := 72
		if !first {
			buf.WriteByte(' ')
			limit = 71
		}
		if len(line) <= limit {
			buf.WriteString(line)
			buf.WriteString("\r\n")
			return
		}
		cut := limit
		for cut > 0 && !utf8.RuneStart(line[cut]) {
			cut--
		}
		if cut == 0 {
			cut = limit
		}
		buf.WriteString(line[:cut])
		buf.WriteString("\r\n")
		line = line[cut:]
		first = false
	}
}

// BuildV1SignatureFiles generates META-INF/{MANIFEST.MF, ANDROIDD.SF, ANDROIDD.RSA} for JAR v1 signing.
func BuildV1SignatureFiles(digests map[string][32]byte, creds *SigningCredentials) (manifestMF, sigSF, sigRSA []byte, err error) {
	names := make([]string, 0, len(digests))
	for name := range digests {
		if strings.HasPrefix(name, "META-INF/") {
			continue
		}
		names = append(names, name)
	}
	sort.Strings(names)

	var mainSection bytes.Buffer
	writeManifestLine(&mainSection, "Manifest-Version", "1.0")
	writeManifestLine(&mainSection, "Created-By", "PlayAgain525Converter")
	mainSection.WriteString("\r\n")
	mainBytes := mainSection.Bytes()

	var mf bytes.Buffer
	mf.Write(mainBytes)

	type secDigest struct {
		name   string
		digest [32]byte
	}
	secDigests := make([]secDigest, 0, len(names))
	var secBuf bytes.Buffer

	for _, name := range names {
		secBuf.Reset()
		d := digests[name]
		writeManifestLine(&secBuf, "Name", name)
		writeManifestLine(&secBuf, "SHA-256-Digest", base64.StdEncoding.EncodeToString(d[:]))
		secBuf.WriteString("\r\n")
		sb := secBuf.Bytes()
		mf.Write(sb)
		secDigests = append(secDigests, secDigest{
			name:   name,
			digest: sha256.Sum256(sb),
		})
	}
	manifestMF = mf.Bytes()

	mfSum := sha256.Sum256(manifestMF)
	mainSum := sha256.Sum256(mainBytes)

	var sf bytes.Buffer
	writeManifestLine(&sf, "Signature-Version", "1.0")
	writeManifestLine(&sf, "Created-By", "PlayAgain525Converter")
	writeManifestLine(&sf, "SHA-256-Digest-Manifest", base64.StdEncoding.EncodeToString(mfSum[:]))
	writeManifestLine(&sf, "SHA-256-Digest-Manifest-Main-Attributes", base64.StdEncoding.EncodeToString(mainSum[:]))
	writeManifestLine(&sf, "X-Android-APK-Signed", "2")
	sf.WriteString("\r\n")
	for _, s := range secDigests {
		writeManifestLine(&sf, "Name", s.name)
		writeManifestLine(&sf, "SHA-256-Digest", base64.StdEncoding.EncodeToString(s.digest[:]))
		sf.WriteString("\r\n")
	}
	sigSF = sf.Bytes()

	sigRSA, err = buildPKCS7SignedData(sigSF, creds)
	if err != nil {
		return nil, nil, nil, err
	}
	return manifestMF, sigSF, sigRSA, nil
}

type pkcs7ContentInfo struct {
	ContentType asn1.ObjectIdentifier
	Content     pkcs7SignedData `asn1:"explicit,tag:0"`
}

type pkcs7EncapContentInfo struct {
	ContentType asn1.ObjectIdentifier
}

type pkcs7IssuerAndSerial struct {
	Issuer       asn1.RawValue
	SerialNumber *big.Int
}

type pkcs7SignerInfo struct {
	Version            int
	SID                pkcs7IssuerAndSerial
	DigestAlgorithm    pkix.AlgorithmIdentifier
	SignatureAlgorithm pkix.AlgorithmIdentifier
	Signature          []byte
}

type pkcs7SignedData struct {
	Version          int
	DigestAlgorithms []pkix.AlgorithmIdentifier `asn1:"set"`
	EncapContentInfo pkcs7EncapContentInfo
	Certificates     asn1.RawValue
	SignerInfos      []pkcs7SignerInfo `asn1:"set"`
}

func buildPKCS7SignedData(sfBytes []byte, creds *SigningCredentials) ([]byte, error) {
	sfDigest := sha256.Sum256(sfBytes)
	signature, err := rsa.SignPKCS1v15(rand.Reader, creds.PrivKey, crypto.SHA256, sfDigest[:])
	if err != nil {
		return nil, fmt.Errorf("RSA v1 签名失败: %w", err)
	}

	sha256Alg := pkix.AlgorithmIdentifier{
		Algorithm:  oidSHA256,
		Parameters: asn1.NullRawValue,
	}
	rsaAlg := pkix.AlgorithmIdentifier{
		Algorithm:  oidRSAEncryption,
		Parameters: asn1.NullRawValue,
	}

	ci := pkcs7ContentInfo{
		ContentType: oidPKCS7SignedData,
		Content: pkcs7SignedData{
			Version:          1,
			DigestAlgorithms: []pkix.AlgorithmIdentifier{sha256Alg},
			EncapContentInfo: pkcs7EncapContentInfo{ContentType: oidPKCS7Data},
			Certificates: asn1.RawValue{
				Class:      asn1.ClassContextSpecific,
				Tag:        0,
				IsCompound: true,
				Bytes:      creds.Cert.Raw,
			},
			SignerInfos: []pkcs7SignerInfo{{
				Version: 1,
				SID: pkcs7IssuerAndSerial{
					Issuer:       asn1.RawValue{FullBytes: creds.Cert.RawIssuer},
					SerialNumber: creds.Cert.SerialNumber,
				},
				DigestAlgorithm:    sha256Alg,
				SignatureAlgorithm: rsaAlg,
				Signature:          signature,
			}},
		},
	}
	return asn1.Marshal(ci)
}

func appendLPBytes(dst *bytes.Buffer, b []byte) {
	var sz [4]byte
	binary.LittleEndian.PutUint32(sz[:], uint32(len(b)))
	dst.Write(sz[:])
	dst.Write(b)
}

func chunkDigestsReader(r io.Reader, size int64) ([][32]byte, error) {
	numChunks := int((size + apkSigChunkSize - 1) / apkSigChunkSize)
	out := make([][32]byte, 0, numChunks)
	buf := make([]byte, apkSigChunkSize)
	var hdr [5]byte
	hdr[0] = 0xa5

	remaining := size
	for remaining > 0 {
		want := int64(apkSigChunkSize)
		if remaining < want {
			want = remaining
		}
		if _, err := io.ReadFull(r, buf[:want]); err != nil {
			return nil, err
		}
		binary.LittleEndian.PutUint32(hdr[1:5], uint32(want))
		h := sha256.New()
		h.Write(hdr[:])
		h.Write(buf[:want])
		var sum [32]byte
		h.Sum(sum[:0])
		out = append(out, sum)
		remaining -= want
	}
	return out, nil
}

// ApplyV2Signature inserts an APK Signature Scheme v2 Signing Block before the Central Directory.
func ApplyV2Signature(apkFile *os.File, cdOffset int64, cdBytes, eocdBytes []byte, creds *SigningCredentials) error {
	// Section 1: [0, cdOffset)
	sec1Reader := io.NewSectionReader(apkFile, 0, cdOffset)
	c1, err := chunkDigestsReader(sec1Reader, cdOffset)
	if err != nil {
		return fmt.Errorf("计算 APK v2 Section 1 摘要失败: %w", err)
	}
	// Section 2: Central Directory
	c2, err := chunkDigestsReader(bytes.NewReader(cdBytes), int64(len(cdBytes)))
	if err != nil {
		return fmt.Errorf("计算 APK v2 Section 2 摘要失败: %w", err)
	}
	// Section 3: EOCD (with original cdOffset, matching verifier's pre-block offset)
	c3, err := chunkDigestsReader(bytes.NewReader(eocdBytes), int64(len(eocdBytes)))
	if err != nil {
		return fmt.Errorf("计算 APK v2 Section 3 摘要失败: %w", err)
	}

	totalChunks := uint32(len(c1) + len(c2) + len(c3))
	topH := sha256.New()
	var topHdr [5]byte
	topHdr[0] = 0x5a
	binary.LittleEndian.PutUint32(topHdr[1:5], totalChunks)
	topH.Write(topHdr[:])
	for _, list := range [][][32]byte{c1, c2, c3} {
		for _, d := range list {
			topH.Write(d[:])
		}
	}
	contentDigest := topH.Sum(nil)

	// Build signedData
	var digestEntry bytes.Buffer
	var algBuf [4]byte
	binary.LittleEndian.PutUint32(algBuf[:], apkSigV2AlgRSA256)
	digestEntry.Write(algBuf[:])
	appendLPBytes(&digestEntry, contentDigest)

	var digestsSeq bytes.Buffer
	appendLPBytes(&digestsSeq, digestEntry.Bytes())

	var certsSeq bytes.Buffer
	appendLPBytes(&certsSeq, creds.Cert.Raw)

	var signedData bytes.Buffer
	appendLPBytes(&signedData, digestsSeq.Bytes())
	appendLPBytes(&signedData, certsSeq.Bytes())
	appendLPBytes(&signedData, nil) // additional attributes (empty)

	sdBytes := signedData.Bytes()
	sdSum := sha256.Sum256(sdBytes)
	sigBytes, err := rsa.SignPKCS1v15(rand.Reader, creds.PrivKey, crypto.SHA256, sdSum[:])
	if err != nil {
		return fmt.Errorf("RSA v2 签名失败: %w", err)
	}

	var sigEntry bytes.Buffer
	sigEntry.Write(algBuf[:])
	appendLPBytes(&sigEntry, sigBytes)
	var sigsSeq bytes.Buffer
	appendLPBytes(&sigsSeq, sigEntry.Bytes())

	pubKeyDER, err := x509.MarshalPKIXPublicKey(&creds.PrivKey.PublicKey)
	if err != nil {
		return fmt.Errorf("导出公钥 SPKI 失败: %w", err)
	}

	var signer bytes.Buffer
	appendLPBytes(&signer, sdBytes)
	appendLPBytes(&signer, sigsSeq.Bytes())
	appendLPBytes(&signer, pubKeyDER)

	var signersSeq bytes.Buffer
	appendLPBytes(&signersSeq, signer.Bytes())

	var v2Block bytes.Buffer
	appendLPBytes(&v2Block, signersSeq.Bytes())
	v2Val := v2Block.Bytes()

	// Build APK Signing Block pairs + 4096-byte alignment padding
	var pairs bytes.Buffer
	var pairHdr [12]byte
	binary.LittleEndian.PutUint64(pairHdr[0:8], uint64(4+len(v2Val)))
	binary.LittleEndian.PutUint32(pairHdr[8:12], apkSigV2SchemeID)
	pairs.Write(pairHdr[:])
	pairs.Write(v2Val)

	totalBlockLen := 8 + pairs.Len() + 8 + 16
	if rem := totalBlockLen % 4096; rem != 0 {
		padTotal := 4096 - rem
		if padTotal < 12 {
			padTotal += 4096
		}
		padValLen := padTotal - 12
		binary.LittleEndian.PutUint64(pairHdr[0:8], uint64(4+padValLen))
		binary.LittleEndian.PutUint32(pairHdr[8:12], apkSigVerityPadID)
		pairs.Write(pairHdr[:])
		pairs.Write(make([]byte, padValLen))
	}

	sizeOfBlock := uint64(pairs.Len() + 8 + 16)
	var signingBlock bytes.Buffer
	signingBlock.Grow(8 + int(sizeOfBlock))
	var sz8 [8]byte
	binary.LittleEndian.PutUint64(sz8[:], sizeOfBlock)
	signingBlock.Write(sz8[:])
	signingBlock.Write(pairs.Bytes())
	signingBlock.Write(sz8[:])
	signingBlock.WriteString(apkSigBlockMagic)

	sbBytes := signingBlock.Bytes()
	newCDOffset := cdOffset + int64(len(sbBytes))

	patchedEOCD := make([]byte, len(eocdBytes))
	copy(patchedEOCD, eocdBytes)
	binary.LittleEndian.PutUint32(patchedEOCD[16:20], uint32(newCDOffset))

	if _, err := apkFile.Seek(cdOffset, io.SeekStart); err != nil {
		return err
	}
	if _, err := apkFile.Write(sbBytes); err != nil {
		return err
	}
	if _, err := apkFile.Write(cdBytes); err != nil {
		return err
	}
	if _, err := apkFile.Write(patchedEOCD); err != nil {
		return err
	}
	return apkFile.Truncate(newCDOffset + int64(len(cdBytes)) + int64(len(patchedEOCD)))
}
