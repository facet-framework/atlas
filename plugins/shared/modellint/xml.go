package modellint

import (
	"cmp"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"slices"
	"strings"
)

type Format struct {
	ModelNamespace func(string) bool
	DINamespace    func(string) bool
	Shape, Edge    string
	DIReference    string
	CharsetReader  func(string, io.Reader) (io.Reader, error)
}

type Element struct {
	Kind, Name string
	TopLevel   bool
	Duplicate  bool
	DI         map[string]int
	Extensions []string
}

type Index struct {
	Elements map[string]Element
}

type xmlFrame struct {
	id        string
	namespace map[string]string
}

func Inspect(source string, format Format) (Index, error) {
	decoder := xml.NewDecoder(strings.NewReader(strings.TrimPrefix(source, "\ufeff")))
	decoder.CharsetReader = format.CharsetReader
	index := Index{Elements: map[string]Element{}}
	diagram := map[string]map[string]int{}
	var stack []xmlFrame
	var root xml.Name
	var targetNamespace string
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return Index{}, err
		}
		switch token := token.(type) {
		case xml.StartElement:
			depth := len(stack)
			if depth == 0 {
				if root.Local != "" || token.Name.Local != "definitions" || !format.ModelNamespace(token.Name.Space) {
					return Index{}, fmt.Errorf("expected model definitions")
				}
				root = token.Name
				targetNamespace = attribute(token, "targetNamespace")
				if targetNamespace == "" {
					targetNamespace = attribute(token, "namespace")
				}
			}
			var frame xmlFrame
			if depth > 0 {
				frame.namespace = stack[depth-1].namespace
			}
			frame.namespace = namespaceScope(frame.namespace, token)
			switch {
			case token.Name.Space == root.Space && depth > 0 && token.Name.Local == "extensionElements":
				parent := stack[depth-1].id
				extension, err := canonicalExtension(decoder, token)
				if err != nil {
					return Index{}, err
				}
				if parent != "" {
					element := index.Elements[parent]
					element.Extensions = append(element.Extensions, extension)
					index.Elements[parent] = element
				}
				continue
			case token.Name.Space == root.Space:
				frame.id = attribute(token, "id")
				if frame.id != "" {
					element, exists := index.Elements[frame.id]
					if exists {
						element.Duplicate = true
					} else {
						element = Element{Kind: token.Name.Local, Name: attribute(token, "name"), TopLevel: depth == 1}
					}
					index.Elements[frame.id] = element
				}
			case format.DINamespace(token.Name.Space) && (token.Name.Local == format.Shape || token.Name.Local == format.Edge):
				ref := attribute(token, format.DIReference)
				if prefix, id, qualified := strings.Cut(ref, ":"); qualified {
					if ns := frame.namespace[prefix]; ns == "" || (ns != targetNamespace && ns != root.Space) {
						ref = ""
					} else {
						ref = id
					}
				}
				if ref != "" {
					if diagram[ref] == nil {
						diagram[ref] = map[string]int{}
					}
					diagram[ref][token.Name.Local]++
				}
			}
			stack = append(stack, frame)
		case xml.EndElement:
			stack = stack[:len(stack)-1]
		case xml.CharData:
			if len(stack) == 0 && strings.TrimSpace(string(token)) != "" {
				return Index{}, fmt.Errorf("unexpected text outside definitions")
			}
		}
	}
	if root.Local == "" {
		return Index{}, fmt.Errorf("expected model definitions")
	}
	for ref, di := range diagram {
		if element, found := index.Elements[ref]; found {
			element.DI = di
			index.Elements[ref] = element
		}
	}
	return index, nil
}

func attribute(element xml.StartElement, local string) string {
	for _, attr := range element.Attr {
		if attr.Name.Space == "" && attr.Name.Local == local {
			return attr.Value
		}
	}
	return ""
}

func namespaceScope(parent map[string]string, element xml.StartElement) map[string]string {
	var scope map[string]string
	for _, attr := range element.Attr {
		if attr.Name.Space != "xmlns" {
			continue
		}
		if scope == nil {
			scope = make(map[string]string, len(parent)+1)
			for key, uri := range parent {
				scope[key] = uri
			}
		}
		scope[attr.Name.Local] = attr.Value
	}
	if scope == nil {
		return parent
	}
	return scope
}

// Canonicalize expanded names and attribute order, preserve text (including
// whitespace), and coalesce adjacent character data across CDATA boundaries.
func canonicalExtension(decoder *xml.Decoder, start xml.StartElement) (string, error) {
	var canonical strings.Builder
	encoder := json.NewEncoder(&canonical)
	write := func(token any) {
		// The token types here contain only concrete structs and strings.
		_ = encoder.Encode(token)
	}
	writeStart := func(element xml.StartElement) {
		element.Attr = slices.DeleteFunc(element.Attr, func(a xml.Attr) bool {
			return a.Name.Space == "xmlns" || a.Name.Space == "" && a.Name.Local == "xmlns"
		})
		slices.SortFunc(element.Attr, func(a, b xml.Attr) int {
			if byURI := cmp.Compare(a.Name.Space, b.Name.Space); byURI != 0 {
				return byURI
			}
			return cmp.Compare(a.Name.Local, b.Name.Local)
		})
		if len(element.Attr) == 0 {
			element.Attr = nil
		}
		write(element)
	}
	writeStart(start)
	var text strings.Builder
	for depth := 1; depth > 0; {
		token, err := decoder.Token()
		if err != nil {
			return "", err
		}
		if chars, ok := token.(xml.CharData); ok {
			text.Write(chars)
			continue
		}
		if text.Len() != 0 {
			write(text.String())
			text.Reset()
		}
		switch token := token.(type) {
		case xml.StartElement:
			depth++
			writeStart(token)
		case xml.EndElement:
			depth--
			write(token)
		case xml.Comment:
			write(struct{ Comment string }{string(token)})
		case xml.ProcInst:
			write(token)
		case xml.Directive:
			write(struct{ Directive string }{string(token)})
		}
	}
	return canonical.String(), nil
}
