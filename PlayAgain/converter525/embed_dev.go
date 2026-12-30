//go:build !embed_assets

package main

var (
	embeddedPatchBundle []byte
	embeddedSignCert    []byte
	embeddedSignKey     []byte
)

const hasEmbeddedAssets = false
