package engine

import (
	"regexp"
	"strings"
)

var feelNamePart = regexp.MustCompile(`^[\pL_?][\pL\pM\p{Nd}_?·'/*+\p{Zs}\t-]*$`)
var feelExpressionOperator = regexp.MustCompile(`[\p{Zs}\t]+[-+*/][\p{Zs}\t]+|\*\*|//|/\*|\*/`)

func isInputName(name string) bool {
	// In a table input, compact punctuation can belong to a name. An
	// arithmetic operator surrounded by whitespace starts an expression.
	if feelExpressionOperator.MatchString(name) {
		return false
	}
	for part := range strings.SplitSeq(name, ".") {
		if part != strings.TrimSpace(part) || !feelNamePart.MatchString(part) {
			return false
		}
		words := strings.Fields(part)
		switch words[0] {
		case "if", "for", "some", "every", "and", "or", "in", "true", "false", "null":
			return false
		}
		for i := 1; i < len(words)-1; i++ {
			switch words[i] {
			case "and", "or", "in":
				return false
			case "instance":
				if words[i+1] == "of" && i+2 < len(words) {
					return false
				}
			}
		}
	}
	return true
}

func nestedInput(inputs map[string]any, root, path string) (any, bool) {
	raw := inputs[root]
	for part := range strings.SplitSeq(path, ".") {
		object, ok := raw.(map[string]any)
		if !ok {
			return nil, false
		}
		raw, ok = object[part]
		if !ok {
			return nil, false
		}
	}
	return raw, true
}
