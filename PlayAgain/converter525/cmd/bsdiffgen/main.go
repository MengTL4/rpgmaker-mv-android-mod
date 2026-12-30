package main

import (
	"fmt"
	"os"

	"playagain/converter525/internal/bsdiff"
)

// Helper invoked by pack_converter525.py: computes fast suffix-array BSDIFF40 raw streams.
// Usage: bsdiffgen <oldFile> <newFile> <outRawFile>
func main() {
	if len(os.Args) != 4 {
		fmt.Fprintf(os.Stderr, "usage: %s <old> <new> <out.raw>\n", os.Args[0])
		os.Exit(2)
	}
	oldData, err := os.ReadFile(os.Args[1])
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	newData, err := os.ReadFile(os.Args[2])
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	ctrl, diff, extra := bsdiff.DiffRaw(oldData, newData)
	out, err := os.Create(os.Args[3])
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if err := bsdiff.WriteRawContainer(out, int64(len(newData)), ctrl, diff, extra); err != nil {
		out.Close()
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if err := out.Close(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
