// Package readerfiles follows the references the built reader makes to its own
// files, starting at its index page.
//
// The bundler splits the reader into an entry module and chunks that are named
// with their content hash and loaded later through import statements. A file
// list written down by hand falls behind the moment a chunk is added or
// renamed; a release that missed two chunks opened to a blank page. Following
// the references instead finds every file the browser will ask for, whatever
// the bundler called it.
package readerfiles

import (
	"fmt"
	"path"
	"regexp"
	"strings"
)

// Entry is the page the browser loads first.
const Entry = "index.html"

var (
	// <script src> and <link href> in the index page.
	htmlReference = regexp.MustCompile(`<(?:script|link)\b[^>]*?\s(?:src|href)\s*=\s*["']([^"']+)["']`)
	// Static and dynamic module specifiers: import"./a.js", from"./a.js",
	// import("./a.js"), export*from"./a.js".
	moduleReference = regexp.MustCompile("(?:\\bfrom|\\bimport)\\s*\\(?\\s*[\"'`](\\.{1,2}/[^\"'`]+)[\"'`]")
	// @import and url() in stylesheets.
	styleReference = regexp.MustCompile(`(?:@import\s+|url\(\s*)["']?([^"')\s]+)`)
)

// References returns the files name refers to, as paths relative to the
// reader's root. Data URLs, fragments and other origins are not files of the
// reader and are left out.
func References(name string, content []byte) []string {
	var pattern *regexp.Regexp
	switch path.Ext(name) {
	case ".html":
		pattern = htmlReference
	case ".js", ".mjs":
		pattern = moduleReference
	case ".css":
		pattern = styleReference
	default:
		return nil
	}
	var result []string
	for _, match := range pattern.FindAllSubmatch(content, -1) {
		if target, ok := resolve(name, string(match[1])); ok {
			result = append(result, target)
		}
	}
	return result
}

func resolve(from, reference string) (string, bool) {
	reference, _, _ = strings.Cut(reference, "#")
	reference, _, _ = strings.Cut(reference, "?")
	if reference == "" || strings.Contains(reference, ":") || strings.HasPrefix(reference, "//") || strings.Contains(reference, "${") {
		return "", false
	}
	if strings.HasPrefix(reference, "/") {
		return strings.TrimPrefix(path.Clean(reference), "/"), true
	}
	return path.Join(path.Dir(from), reference), true
}

// Crawl reads Entry with read and every file it refers to, transitively, and
// returns their names in the order found. It fails on the first file read
// cannot return and names the file that referred to it.
func Crawl(read func(name string) ([]byte, error)) ([]string, error) {
	seen := map[string]bool{Entry: true}
	queue := []string{Entry}
	referrer := map[string]string{}
	for i := 0; i < len(queue); i++ {
		name := queue[i]
		content, err := read(name)
		if err != nil {
			if from := referrer[name]; from != "" {
				return queue[:i], fmt.Errorf("%s, referenced by %s: %w", name, from, err)
			}
			return queue[:i], fmt.Errorf("%s: %w", name, err)
		}
		for _, target := range References(name, content) {
			if !seen[target] {
				seen[target] = true
				referrer[target] = name
				queue = append(queue, target)
			}
		}
	}
	return queue, nil
}
