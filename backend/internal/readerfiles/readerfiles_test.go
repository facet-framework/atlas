package readerfiles

import (
	"io/fs"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
)

func reader(files fstest.MapFS) func(string) ([]byte, error) {
	return func(name string) ([]byte, error) { return fs.ReadFile(files, name) }
}

func TestCrawlFollowsEveryReferenceTransitively(t *testing.T) {
	files := fstest.MapFS{
		"index.html":         {Data: []byte(`<link rel="icon" href="data:image/svg+xml,x"/><link rel="stylesheet" href="/atlas.css"/><script src="/theme-init.js"></script><script type="module" src="/atlas.js"></script>`)},
		"atlas.css":          {Data: []byte(`.a{background:url(data:font/woff2;base64,AA)}.b{fill:url(#hatch)}`)},
		"theme-init.js":      {Data: []byte(`document.documentElement.dataset.theme="dark";`)},
		"atlas.js":           {Data: []byte("import{a as b}from\"./chunk-AAAAAAAA.js\";const e=()=>import(\"./Editor-BBBBBBBB.js\");const u=`url(#${m}-wash)`;")},
		"chunk-AAAAAAAA.js":  {Data: []byte(`export const a=1;`)},
		"Editor-BBBBBBBB.js": {Data: []byte(`import"./chunk-AAAAAAAA.js";export*from"./chunk-CCCCCCCC.js";`)},
		"chunk-CCCCCCCC.js":  {Data: []byte(`export const c=1;`)},
	}
	got, err := Crawl(reader(files))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"index.html", "atlas.css", "theme-init.js", "atlas.js", "chunk-AAAAAAAA.js", "Editor-BBBBBBBB.js", "chunk-CCCCCCCC.js"}
	if !slices.Equal(got, want) {
		t.Fatalf("Crawl = %v, want %v", got, want)
	}
}

func TestCrawlNamesTheMissingChunkAndItsReferrer(t *testing.T) {
	files := fstest.MapFS{
		"index.html": {Data: []byte(`<script type="module" src="/atlas.js"></script>`)},
		"atlas.js":   {Data: []byte(`import{a}from"./chunk-AAAAAAAA.js";`)},
	}
	_, err := Crawl(reader(files))
	if err == nil || !strings.Contains(err.Error(), "chunk-AAAAAAAA.js, referenced by atlas.js") {
		t.Fatalf("Crawl error = %v, want the missing chunk and atlas.js named", err)
	}
}

func TestCrawlFailsWithoutAnIndexPage(t *testing.T) {
	if _, err := Crawl(reader(fstest.MapFS{})); err == nil {
		t.Fatal("Crawl succeeded without index.html")
	}
}
