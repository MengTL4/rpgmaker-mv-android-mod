package bsdiff

import (
	"bytes"
	"compress/bzip2"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
)

const Magic = "BSDIFF40"

// offtin decodes a BSDIFF40 sign-magnitude 64-bit little-endian integer.
func offtin(buf []byte) int64 {
	y := int64(buf[7] & 0x7f)
	for i := 6; i >= 0; i-- {
		y = y*256 + int64(buf[i])
	}
	if buf[7]&0x80 != 0 {
		y = -y
	}
	return y
}

// offtout encodes a signed 64-bit integer into BSDIFF40 sign-magnitude little-endian format.
func offtout(x int64, buf []byte) {
	var y uint64
	if x < 0 {
		y = uint64(-x)
	} else {
		y = uint64(x)
	}
	for i := 0; i < 8; i++ {
		buf[i] = byte(y & 0xff)
		y >>= 8
	}
	if x < 0 {
		buf[7] |= 0x80
	}
}

// Patch applies a standard BSDIFF40 patch to oldData and returns the reconstructed bytes.
func Patch(oldData, patchData []byte) ([]byte, error) {
	if len(patchData) < 32 {
		return nil, errors.New("bsdiff 补丁头长度不足")
	}
	if string(patchData[:8]) != Magic {
		return nil, fmt.Errorf("无效的 bsdiff 魔数: %q", string(patchData[:8]))
	}
	ctrlLen := offtin(patchData[8:16])
	diffLen := offtin(patchData[16:24])
	newSize := offtin(patchData[24:32])
	if ctrlLen < 0 || diffLen < 0 || newSize < 0 || 32+ctrlLen+diffLen > int64(len(patchData)) {
		return nil, errors.New("bsdiff 补丁头字段越界")
	}

	ctrlReader := bzip2.NewReader(bytes.NewReader(patchData[32 : 32+ctrlLen]))
	diffReader := bzip2.NewReader(bytes.NewReader(patchData[32+ctrlLen : 32+ctrlLen+diffLen]))
	extraReader := bzip2.NewReader(bytes.NewReader(patchData[32+ctrlLen+diffLen:]))

	newData := make([]byte, newSize)
	oldSize := int64(len(oldData))
	var oldPos, newPos int64
	var ctrlBuf [24]byte

	for newPos < newSize {
		if _, err := io.ReadFull(ctrlReader, ctrlBuf[:]); err != nil {
			return nil, fmt.Errorf("读取 bsdiff 控制流失败: %w", err)
		}
		addLen := offtin(ctrlBuf[0:8])
		copyLen := offtin(ctrlBuf[8:16])
		seekDelta := offtin(ctrlBuf[16:24])

		if addLen < 0 || copyLen < 0 || newPos+addLen > newSize {
			return nil, errors.New("bsdiff 控制块 addLen 越界")
		}
		if addLen > 0 {
			if _, err := io.ReadFull(diffReader, newData[newPos:newPos+addLen]); err != nil {
				return nil, fmt.Errorf("读取 bsdiff 差分流失败: %w", err)
			}
			for i := int64(0); i < addLen; i++ {
				op := oldPos + i
				if op >= 0 && op < oldSize {
					newData[newPos+i] += oldData[op]
				}
			}
		}
		newPos += addLen
		oldPos += addLen

		if newPos+copyLen > newSize {
			return nil, errors.New("bsdiff 控制块 copyLen 越界")
		}
		if copyLen > 0 {
			if _, err := io.ReadFull(extraReader, newData[newPos:newPos+copyLen]); err != nil {
				return nil, fmt.Errorf("读取 bsdiff 附加流失败: %w", err)
			}
		}
		newPos += copyLen
		oldPos += seekDelta
	}
	return newData, nil
}

func split(I, V []int, start, length, h int) {
	if length < 16 {
		for k := start; k < start+length; {
			j := 1
			x := V[I[k]+h]
			for i := 1; k+i < start+length; i++ {
				if V[I[k+i]+h] < x {
					x = V[I[k+i]+h]
					j = 0
				}
				if V[I[k+i]+h] == x {
					I[k+j], I[k+i] = I[k+i], I[k+j]
					j++
				}
			}
			for i := 0; i < j; i++ {
				V[I[k+i]] = k + j - 1
			}
			if j == 1 {
				I[k] = -1
			}
			k += j
		}
		return
	}

	x := V[I[start+length/2]+h]
	jj, kk := 0, 0
	for i := start; i < start+length; i++ {
		if V[I[i]+h] < x {
			jj++
		}
		if V[I[i]+h] == x {
			kk++
		}
	}
	jj += start
	kk += jj

	i := start
	j := 0
	k := 0
	for i < jj {
		if V[I[i]+h] < x {
			i++
		} else if V[I[i]+h] == x {
			I[i], I[jj+j] = I[jj+j], I[i]
			j++
		} else {
			I[i], I[kk+k] = I[kk+k], I[i]
			k++
		}
	}
	for jj+j < kk {
		if V[I[jj+j]+h] == x {
			j++
		} else {
			I[jj+j], I[kk+k] = I[kk+k], I[jj+j]
			k++
		}
	}

	if jj > start {
		split(I, V, start, jj-start, h)
	}
	for i := 0; i < kk-jj; i++ {
		V[I[jj+i]] = kk - 1
	}
	if jj == kk-1 {
		I[jj] = -1
	}
	if start+length > kk {
		split(I, V, kk, start+length-kk, h)
	}
}

func qsufsort(old []byte) []int {
	oldSize := len(old)
	I := make([]int, oldSize+1)
	V := make([]int, oldSize+1)
	var buckets [256]int

	for i := 0; i < oldSize; i++ {
		buckets[old[i]]++
	}
	for i := 1; i < 256; i++ {
		buckets[i] += buckets[i-1]
	}
	for i := 255; i > 0; i-- {
		buckets[i] = buckets[i-1]
	}
	buckets[0] = 0

	for i := 0; i < oldSize; i++ {
		buckets[old[i]]++
		I[buckets[old[i]]] = i
	}
	I[0] = oldSize
	for i := 0; i < oldSize; i++ {
		V[i] = buckets[old[i]]
	}
	V[oldSize] = 0
	for i := 1; i < 256; i++ {
		if buckets[i] == buckets[i-1]+1 {
			I[buckets[i]] = -1
		}
	}
	I[0] = -1

	for h := 1; I[0] != -(oldSize + 1); h += h {
		length := 0
		var i int
		for i = 0; i < oldSize+1; {
			if I[i] < 0 {
				length -= I[i]
				i -= I[i]
			} else {
				if length != 0 {
					I[i-length] = -length
				}
				length = V[I[i]] + 1 - i
				split(I, V, i, length, h)
				i += length
				length = 0
			}
		}
		if length != 0 {
			I[i-length] = -length
		}
	}

	for i := 0; i < oldSize+1; i++ {
		I[V[i]] = i
	}
	return I
}

func matchLen(old, new []byte) int {
	n := len(old)
	if len(new) < n {
		n = len(new)
	}
	i := 0
	for i < n && old[i] == new[i] {
		i++
	}
	return i
}

func searchSA(I []int, old, new []byte, st, en int) (pos, length int) {
	if en-st < 2 {
		x := matchLen(old[I[st]:], new)
		y := matchLen(old[I[en]:], new)
		if x > y {
			return I[st], x
		}
		return I[en], y
	}
	x := st + (en-st)/2
	cmpLen := len(old) - I[x]
	if len(new) < cmpLen {
		cmpLen = len(new)
	}
	if bytes.Compare(old[I[x]:I[x]+cmpLen], new[:cmpLen]) < 0 {
		return searchSA(I, old, new, x, en)
	}
	return searchSA(I, old, new, st, x)
}

// DiffRaw computes the three uncompressed BSDIFF40 streams (ctrl, diff, extra).
func DiffRaw(oldData, newData []byte) (ctrl, diff, extra []byte) {
	oldSize := len(oldData)
	newSize := len(newData)
	I := qsufsort(oldData)

	var ctrlBuf bytes.Buffer
	var diffBuf bytes.Buffer
	var extraBuf bytes.Buffer
	var triple [24]byte

	scan := 0
	matchLength := 0
	pos := 0
	lastScan := 0
	lastPos := 0
	lastOffset := 0

	for scan < newSize {
		oldScore := 0
		scan += matchLength
		for scsc := scan; scan < newSize; scan++ {
			pos, matchLength = searchSA(I, oldData, newData[scan:], 0, oldSize)
			for ; scsc < scan+matchLength; scsc++ {
				if scsc+lastOffset < oldSize && oldData[scsc+lastOffset] == newData[scsc] {
					oldScore++
				}
			}
			if (matchLength == oldScore && matchLength != 0) || matchLength > oldScore+8 {
				break
			}
			if scan+lastOffset < oldSize && oldData[scan+lastOffset] == newData[scan] {
				oldScore--
			}
		}

		if matchLength != oldScore || scan == newSize {
			s, Sf, lenf := 0, 0, 0
			for i := 0; lastScan+i < scan && lastPos+i < oldSize; {
				if oldData[lastPos+i] == newData[lastScan+i] {
					s++
				}
				i++
				if s*2-i > Sf*2-lenf {
					Sf = s
					lenf = i
				}
			}

			lenb := 0
			if scan < newSize {
				s, Sb := 0, 0
				for i := 1; scan >= lastScan+i && pos >= i; i++ {
					if oldData[pos-i] == newData[scan-i] {
						s++
					}
					if s*2-i > Sb*2-lenb {
						Sb = s
						lenb = i
					}
				}
			}

			if lastScan+lenf > scan-lenb {
				overlap := (lastScan + lenf) - (scan - lenb)
				s, Ss, lens := 0, 0, 0
				for i := 0; i < overlap; i++ {
					if newData[lastScan+lenf-overlap+i] == oldData[lastPos+lenf-overlap+i] {
						s++
					}
					if newData[scan-lenb+i] == oldData[pos-lenb+i] {
						s--
					}
					if s > Ss {
						Ss = s
						lens = i + 1
					}
				}
				lenf += lens - overlap
				lenb -= lens
			}

			for i := 0; i < lenf; i++ {
				diffBuf.WriteByte(newData[lastScan+i] - oldData[lastPos+i])
			}
			extraLen := (scan - lenb) - (lastScan + lenf)
			if extraLen > 0 {
				extraBuf.Write(newData[lastScan+lenf : scan-lenb])
			}

			offtout(int64(lenf), triple[0:8])
			offtout(int64(extraLen), triple[8:16])
			offtout(int64((pos-lenb)-(lastPos+lenf)), triple[16:24])
			ctrlBuf.Write(triple[:])

			lastScan = scan - lenb
			lastPos = pos - lenb
			lastOffset = pos - scan
		}
	}

	return ctrlBuf.Bytes(), diffBuf.Bytes(), extraBuf.Bytes()
}

// WriteRawContainer writes uncompressed streams for external bzip2 packing into BSDIFF40.
func WriteRawContainer(w io.Writer, newSize int64, ctrl, diff, extra []byte) error {
	var hdr [32]byte
	binary.LittleEndian.PutUint64(hdr[0:8], uint64(len(ctrl)))
	binary.LittleEndian.PutUint64(hdr[8:16], uint64(len(diff)))
	binary.LittleEndian.PutUint64(hdr[16:24], uint64(len(extra)))
	binary.LittleEndian.PutUint64(hdr[24:32], uint64(newSize))
	if _, err := w.Write(hdr[:]); err != nil {
		return err
	}
	for _, b := range [][]byte{ctrl, diff, extra} {
		if _, err := w.Write(b); err != nil {
			return err
		}
	}
	return nil
}
