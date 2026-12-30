//go:build embed_assets

package main

import _ "embed"

//go:embed assets/patch525.bin
var embeddedPatchBundle []byte

//go:embed assets/sign_cert.der
var embeddedSignCert []byte

//go:embed assets/sign_key.der
var embeddedSignKey []byte

const hasEmbeddedAssets = true
