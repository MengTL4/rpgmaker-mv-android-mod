package main

import (
	"archive/zip"
	"bufio"
	"bytes"
	"compress/flate"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"hash/crc32"
	"io"
	"math"
	"os"
	"strings"
)

const (
	zipLocalFileHeaderSig  = 0x04034b50
	zipCentralDirHeaderSig = 0x02014b50
	zipEndOfCentralDirSig  = 0x06054b50
	zipMethodStore         = 0
	zipMethodDeflate       = 8
	zipFlagUTF8            = 0x0800
	defaultDOSTime         = 0x0000 // 00:00:00
	defaultDOSDate         = 0x5A21 // 2025-01-01
)

type zipEntryMeta struct {
	name             string
	flags            uint16
	method           uint16
	modTime          uint16
	modDate          uint16
	crc32            uint32
	compressedSize   uint32
	uncompressedSize uint32
	localHeaderOff   uint32
}

// APKWriter writes a zipaligned APK with raw compressed stream copy support.
type APKWriter struct {
	f       *os.File
	bw      *bufio.Writer
	offset  int64
	entries []zipEntryMeta
}

func NewAPKWriter(f *os.File) *APKWriter {
	return &APKWriter{
		f:  f,
		bw: bufio.NewWriterSize(f, 4<<20),
	}
}

func needsUTF8Flag(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] >= 0x80 {
			return true
		}
	}
	return false
}

func alignForStoredEntry(name string) int64 {
	if strings.HasSuffix(strings.ToLower(name), ".so") {
		return 4096
	}
	return 4
}

func (w *APKWriter) writeLocalEntry(name string, method uint16, modTime, modDate uint16, crc, compSize, uncompSize uint32, payload io.Reader) error {
	if w.offset > math.MaxUint32 {
		return fmt.Errorf("APK 大小超过 4GB 限制: %s", name)
	}
	localOff := uint32(w.offset)
	var flags uint16
	if needsUTF8Flag(name) {
		flags |= zipFlagUTF8
	}

	var padLen int
	if method == zipMethodStore {
		align := alignForStoredEntry(name)
		dataStart := w.offset + 30 + int64(len(name))
		rem := dataStart % align
		if rem != 0 {
			padLen = int(align - rem)
		}
	}

	var hdr [30]byte
	binary.LittleEndian.PutUint32(hdr[0:4], zipLocalFileHeaderSig)
	binary.LittleEndian.PutUint16(hdr[4:6], 20) // version needed: 2.0
	binary.LittleEndian.PutUint16(hdr[6:8], flags)
	binary.LittleEndian.PutUint16(hdr[8:10], method)
	binary.LittleEndian.PutUint16(hdr[10:12], modTime)
	binary.LittleEndian.PutUint16(hdr[12:14], modDate)
	binary.LittleEndian.PutUint32(hdr[14:18], crc)
	binary.LittleEndian.PutUint32(hdr[18:22], compSize)
	binary.LittleEndian.PutUint32(hdr[22:26], uncompSize)
	binary.LittleEndian.PutUint16(hdr[26:28], uint16(len(name)))
	binary.LittleEndian.PutUint16(hdr[28:30], uint16(padLen))

	if _, err := w.bw.Write(hdr[:]); err != nil {
		return err
	}
	if _, err := w.bw.WriteString(name); err != nil {
		return err
	}
	if padLen > 0 {
		zeros := make([]byte, padLen)
		if _, err := w.bw.Write(zeros); err != nil {
			return err
		}
	}
	n, err := io.Copy(w.bw, payload)
	if err != nil {
		return err
	}
	if n != int64(compSize) {
		return fmt.Errorf("写入条目 %s 字节数不匹配: got %d want %d", name, n, compSize)
	}

	w.offset += 30 + int64(len(name)) + int64(padLen) + n
	w.entries = append(w.entries, zipEntryMeta{
		name:             name,
		flags:            flags,
		method:           method,
		modTime:          modTime,
		modDate:          modDate,
		crc32:            crc,
		compressedSize:   compSize,
		uncompressedSize: uncompSize,
		localHeaderOff:   localOff,
	})
	return nil
}

// WriteRawCopy copies compressed (or stored) raw entry bytes directly from srcFile without recompressing.
func (w *APKWriter) WriteRawCopy(srcFile *os.File, zf *zip.File, dataOffset int64) error {
	if zf.Method != zipMethodStore && zf.Method != zipMethodDeflate {
		return fmt.Errorf("不支持的 ZIP 压缩方式 %d (%s)", zf.Method, zf.Name)
	}
	sr := io.NewSectionReader(srcFile, dataOffset, int64(zf.CompressedSize64))
	return w.writeLocalEntry(
		zf.Name,
		zf.Method,
		zf.ModifiedTime,
		zf.ModifiedDate,
		zf.CRC32,
		uint32(zf.CompressedSize64),
		uint32(zf.UncompressedSize64),
		sr,
	)
}

// WriteBytes writes an in-memory entry (either STORED or fast DEFLATE) and returns its uncompressed SHA-256.
func (w *APKWriter) WriteBytes(name string, data []byte, store bool) ([32]byte, error) {
	digest := sha256.Sum256(data)
	crc := crc32.ChecksumIEEE(data)
	if store {
		err := w.writeLocalEntry(
			name,
			zipMethodStore,
			defaultDOSTime,
			defaultDOSDate,
			crc,
			uint32(len(data)),
			uint32(len(data)),
			bytes.NewReader(data),
		)
		return digest, err
	}
	var compBuf bytes.Buffer
	fw, err := flate.NewWriter(&compBuf, flate.BestSpeed)
	if err != nil {
		return digest, err
	}
	if _, err := fw.Write(data); err != nil {
		fw.Close()
		return digest, err
	}
	if err := fw.Close(); err != nil {
		return digest, err
	}
	comp := compBuf.Bytes()
	err = w.writeLocalEntry(
		name,
		zipMethodDeflate,
		defaultDOSTime,
		defaultDOSDate,
		crc,
		uint32(len(comp)),
		uint32(len(data)),
		bytes.NewReader(comp),
	)
	return digest, err
}

// Finish flushes all entries, writes the Central Directory and EOCD, and returns offsets + raw CD/EOCD bytes.
func (w *APKWriter) Finish() (cdOffset int64, cdBytes []byte, eocdBytes []byte, err error) {
	if len(w.entries) > math.MaxUint16 {
		return 0, nil, nil, fmt.Errorf("APK 条目数超限: %d", len(w.entries))
	}
	cdOffset = w.offset

	var cd bytes.Buffer
	cd.Grow(len(w.entries) * 96)
	var hdr [46]byte
	for _, e := range w.entries {
		binary.LittleEndian.PutUint32(hdr[0:4], zipCentralDirHeaderSig)
		binary.LittleEndian.PutUint16(hdr[4:6], 20)
		binary.LittleEndian.PutUint16(hdr[6:8], 20)
		binary.LittleEndian.PutUint16(hdr[8:10], e.flags)
		binary.LittleEndian.PutUint16(hdr[10:12], e.method)
		binary.LittleEndian.PutUint16(hdr[12:14], e.modTime)
		binary.LittleEndian.PutUint16(hdr[14:16], e.modDate)
		binary.LittleEndian.PutUint32(hdr[16:20], e.crc32)
		binary.LittleEndian.PutUint32(hdr[20:24], e.compressedSize)
		binary.LittleEndian.PutUint32(hdr[24:28], e.uncompressedSize)
		binary.LittleEndian.PutUint16(hdr[28:30], uint16(len(e.name)))
		binary.LittleEndian.PutUint16(hdr[30:32], 0) // extra len
		binary.LittleEndian.PutUint16(hdr[32:34], 0) // comment len
		binary.LittleEndian.PutUint16(hdr[34:36], 0) // disk start
		binary.LittleEndian.PutUint16(hdr[36:38], 0) // internal attrs
		binary.LittleEndian.PutUint32(hdr[38:42], 0) // external attrs
		binary.LittleEndian.PutUint32(hdr[42:46], e.localHeaderOff)
		cd.Write(hdr[:])
		cd.WriteString(e.name)
	}
	cdBytes = cd.Bytes()

	var eocd [22]byte
	binary.LittleEndian.PutUint32(eocd[0:4], zipEndOfCentralDirSig)
	binary.LittleEndian.PutUint16(eocd[4:6], 0)
	binary.LittleEndian.PutUint16(eocd[6:8], 0)
	binary.LittleEndian.PutUint16(eocd[8:10], uint16(len(w.entries)))
	binary.LittleEndian.PutUint16(eocd[10:12], uint16(len(w.entries)))
	binary.LittleEndian.PutUint32(eocd[12:16], uint32(len(cdBytes)))
	binary.LittleEndian.PutUint32(eocd[16:20], uint32(cdOffset))
	binary.LittleEndian.PutUint16(eocd[20:22], 0)
	eocdBytes = eocd[:]

	if _, err := w.bw.Write(cdBytes); err != nil {
		return 0, nil, nil, err
	}
	if _, err := w.bw.Write(eocdBytes); err != nil {
		return 0, nil, nil, err
	}
	if err := w.bw.Flush(); err != nil {
		return 0, nil, nil, err
	}
	return cdOffset, cdBytes, eocdBytes, nil
}
