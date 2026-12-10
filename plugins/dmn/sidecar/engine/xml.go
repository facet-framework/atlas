package engine

import (
	"encoding/xml"
	"fmt"
	"io"
	"sort"
	"strings"
)

type element struct {
	name     string
	line     int
	attrs    []xml.Attr
	typeName xml.Name
	owner    string
	content  strings.Builder
	children []*element
}

func (n *element) attr(name string) string {
	for _, a := range n.attrs {
		if a.Name.Space == "" && a.Name.Local == name {
			return a.Value
		}
	}
	return ""
}

func (n *element) child(name string) *element {
	for _, c := range n.children {
		if c.name == name {
			return c
		}
	}
	return nil
}

func (n *element) location() sourceLocation {
	return sourceLocation{element: n.name, line: n.line}
}

func (n *element) expressionText() string {
	var parts []string
	walkElements(n, func(e *element) bool {
		if e.name == "textAnnotation" || e.name == "description" {
			return false
		}
		if text := strings.TrimSpace(e.content.String()); text != "" {
			parts = append(parts, text)
		}
		return true
	})
	return strings.Join(parts, "\n")
}

// walkElements visits nodes in source order and skips children when visit returns false.
func walkElements(root *element, visit func(*element) bool) {
	stack := []*element{root}
	for len(stack) > 0 {
		last := len(stack) - 1
		node := stack[last]
		stack = stack[:last]
		if visit(node) {
			for i := len(node.children) - 1; i >= 0; i-- {
				stack = append(stack, node.children[i])
			}
		}
	}
}

func readDefinitions(data string) (*element, []Note, error) {
	data = strings.TrimPrefix(data, "\ufeff")
	dec := xml.NewDecoder(strings.NewReader(data))
	lineStarts := []int64{0}
	for i := 0; i < len(data); i++ {
		if data[i] == '\r' && i+1 < len(data) && data[i+1] == '\n' {
			i++
		}
		if data[i] == '\r' || data[i] == '\n' {
			lineStarts = append(lineStarts, int64(i+1))
		}
	}
	var root *element
	var stack []*element
	var rootNS string
	doctype := false
	for {
		offset := dec.InputOffset()
		token, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, nil, err
		}
		var parent *element
		if len(stack) != 0 {
			parent = stack[len(stack)-1]
		}
		switch t := token.(type) {
		case xml.CharData:
			if parent != nil {
				parent.content.Write(t)
			} else if len(stack) == 0 && strings.Trim(string(t), " \t\r\n") != "" {
				return nil, nil, fmt.Errorf("Unexpected text outside DMN definitions.")
			}
		case xml.Directive:
			if len(stack) != 0 || root != nil || doctype || !hasDoctypeName(string(t)) {
				return nil, nil, fmt.Errorf("Unexpected XML directive outside the document prolog.")
			}
			// The tokenizer does not load the DTD or resolve custom entities.
			doctype = true
		case xml.StartElement:
			if err := checkXMLAttributes(t.Attr); err != nil {
				return nil, nil, err
			}
			if len(stack) == 0 {
				if root != nil {
					return nil, nil, fmt.Errorf("Expected a single DMN definitions element.")
				}
				if t.Name.Local != "definitions" || !modelNamespace(t.Name.Space) {
					return nil, nil, fmt.Errorf("Expected DMN 1.2, 1.3, 1.4 or 1.5 definitions.")
				}
				rootNS = t.Name.Space
			}
			if t.Name.Space != rootNS || (parent == nil && len(stack) != 0) || ignoredElement(t.Name.Local) {
				// Skip the entire subtree so foreign elements cannot contribute DMN logic.
				stack = append(stack, nil)
				continue
			}
			node := &element{
				name: t.Name.Local, attrs: t.Attr,
				line: sort.Search(len(lineStarts), func(i int) bool { return lineStarts[i] > offset }),
			}
			if parent == nil {
				root = node
			} else {
				node.owner = parent.owner
				if id := parent.attr("id"); id != "" {
					node.owner = id
				}
				parent.children = append(parent.children, node)
			}
			stack = append(stack, node)
			node.typeName = qualifiedType(node.attr("typeRef"), stack, root.attr("namespace"))
		case xml.EndElement:
			if parent != nil && parent.name == "typeRef" {
				parent.typeName = qualifiedType(strings.TrimSpace(parent.content.String()), stack, root.attr("namespace"))
			}
			stack = stack[:len(stack)-1]
		}
	}
	if root == nil {
		return nil, nil, fmt.Errorf("Expected DMN definitions.")
	}
	notes := []Note{}
	walkElements(root, func(node *element) bool {
		var content *element
		switch node.name {
		case "description":
			content = node
		case "textAnnotation":
			content = node.child("text")
		default:
			return true
		}
		if content != nil {
			notes = append(notes, Note{
				Kind: node.name, ID: node.attr("id"), Owner: node.owner,
				Line: node.line, Text: strings.TrimSpace(content.content.String()),
			})
		}
		return false
	})
	return root, notes, nil
}

func hasDoctypeName(directive string) bool {
	rest, ok := strings.CutPrefix(directive, "DOCTYPE")
	return ok && len(rest) > 0 && strings.ContainsRune(" \t\r\n", rune(rest[0])) &&
		strings.Trim(rest, " \t\r\n") != ""
}

func checkXMLAttributes(attrs []xml.Attr) error {
	if len(attrs) < 2 {
		return nil
	}
	names := make(map[xml.Name]bool, len(attrs))
	for _, attr := range attrs {
		if names[attr.Name] {
			return fmt.Errorf("Duplicate XML attribute %q.", attr.Name.Local)
		}
		names[attr.Name] = true
	}
	return nil
}

func ignoredElement(name string) bool {
	switch name {
	case "association", "sourceRef", "targetRef", "extensionElements", "question", "allowedAnswers":
		return true
	}
	return false
}

func noteElement(name string) bool {
	return name == "description" || name == "textAnnotation"
}

// @facet: customization/documents/dmn-analysis
// @facet-role: related

func qualifiedType(ref string, stack []*element, modelURI string) xml.Name {
	unresolved := xml.Name{Local: ref}
	prefix, local, ok := strings.Cut(ref, ":")
	if !ok {
		return unresolved
	}
	for i := len(stack) - 1; i >= 0; i-- {
		for _, attr := range stack[i].attrs {
			if attr.Name.Space != "xmlns" || attr.Name.Local != prefix {
				continue
			}
			if attr.Value == modelURI && modelURI != "" {
				return xml.Name{Local: local}
			}
			if feelNamespace(attr.Value) && scalarType(local) {
				return xml.Name{Space: attr.Value, Local: local}
			}
			return unresolved
		}
	}
	return unresolved
}

func modelNamespace(ns string) bool {
	switch ns {
	case "http://www.omg.org/spec/DMN/20180521/MODEL/", "https://www.omg.org/spec/DMN/20191111/MODEL/",
		"https://www.omg.org/spec/DMN/20211108/MODEL/", "https://www.omg.org/spec/DMN/20230324/MODEL/":
		return true
	}
	return false
}

func feelNamespace(ns string) bool {
	switch ns {
	case "http://www.omg.org/spec/DMN/20180521/FEEL/", "https://www.omg.org/spec/DMN/20191111/FEEL/",
		"https://www.omg.org/spec/DMN/20211108/FEEL/", "https://www.omg.org/spec/DMN/20230324/FEEL/":
		return true
	}
	return false
}
