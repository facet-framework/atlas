package review

import (
	"bytes"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"gopkg.in/yaml.v3"
)

// ErrNoScenario is returned when a record has no scenario with the asked id.
var ErrNoScenario = errors.New("scenario not found")

// Scenario is what a record file says about one scenario.
type Scenario struct {
	// Source is the declared source, or empty when the field is absent.
	Source    string
	Deviation bool

	mapping      *yaml.Node
	idKey, idVal *yaml.Node
	srcKey       *yaml.Node
	srcVal       *yaml.Node
	afterSource  *yaml.Node
}

// FindScenario locates a scenario in a feature record by its id. It reads the
// record with node positions, so the caller can edit the text in place.
func FindScenario(data []byte, scenario string) (Scenario, error) {
	var doc yaml.Node
	if err := yaml.Unmarshal(data, &doc); err != nil {
		return Scenario{}, fmt.Errorf("read record: %w", err)
	}
	if doc.Kind != yaml.DocumentNode || len(doc.Content) == 0 {
		return Scenario{}, ErrNoScenario
	}
	scenarios := mappingValue(mappingValue(doc.Content[0], "contract"), "scenarios")
	if scenarios == nil || scenarios.Kind != yaml.SequenceNode {
		return Scenario{}, ErrNoScenario
	}
	for _, item := range scenarios.Content {
		if item.Kind != yaml.MappingNode {
			continue
		}
		out := Scenario{mapping: item}
		for i := 0; i+1 < len(item.Content); i += 2 {
			key, value := item.Content[i], item.Content[i+1]
			switch key.Value {
			case "id":
				out.idKey, out.idVal = key, value
			case "source":
				out.srcKey, out.srcVal = key, value
				out.Source = value.Value
				if i+2 < len(item.Content) {
					out.afterSource = item.Content[i+2]
				}
			case "deviation":
				out.Deviation = value.Kind != yaml.ScalarNode || value.Tag != "!!null"
			}
		}
		if out.idVal != nil && out.idVal.Value == scenario {
			return out, nil
		}
	}
	return Scenario{}, ErrNoScenario
}

func mappingValue(node *yaml.Node, key string) *yaml.Node {
	if node == nil || node.Kind != yaml.MappingNode {
		return nil
	}
	for i := 0; i+1 < len(node.Content); i += 2 {
		if node.Content[i].Value == key {
			return node.Content[i+1]
		}
	}
	return nil
}

// lineEdit changes one line of the original file: replace it, remove it, or
// add lines after it. Lines keep their terminator.
type lineEdit struct {
	line    int // 0-based line in the original file
	replace *string
	remove  bool
	after   []string
}

// splitLines keeps each line's terminator, so a file written back is
// byte-identical outside the edited lines.
func splitLines(data []byte) []string {
	var out []string
	for len(data) > 0 {
		i := bytes.IndexByte(data, '\n')
		if i < 0 {
			out = append(out, string(data))
			break
		}
		out = append(out, string(data[:i+1]))
		data = data[i+1:]
	}
	return out
}

// sourceEdits are the line edits that make the scenario declare to: insert,
// replace, or remove exactly its 'source:' line. Nothing else changes, except
// that removing a line that also carries the sequence item's '- ' hands the
// dash to the next key.
func sourceEdits(lines []string, s Scenario, to string) ([]lineEdit, error) {
	if s.mapping.Style&yaml.FlowStyle != 0 {
		return nil, fmt.Errorf("scenario %q is written as a flow mapping; edit it by hand", s.idVal.Value)
	}
	current := s.Source
	if to == SourceNone {
		to = ""
	}
	if current == to {
		return nil, nil
	}
	switch {
	case s.srcKey == nil:
		// Insert directly below the id, at the id's indentation. "Below the
		// id" is only one line when the id is: a block scalar or a plain
		// scalar continued on the next line would be split in two.
		if s.idVal.Line != s.idKey.Line || !oneLineScalar(lines[s.idVal.Line-1], s.idVal) {
			return nil, fmt.Errorf("scenario %q: the id is not on one line", s.idVal.Value)
		}
		at := s.idKey.Line - 1
		line := lines[at]
		inserted := strings.Repeat(" ", s.idKey.Column-1) + "source: " + to
		if strings.HasSuffix(line, "\n") {
			return []lineEdit{{line: at, after: []string{inserted + lineEnding(line)}}}, nil
		}
		// The id ends the file without a line break: terminate it the way
		// the line before it is terminated, and leave the new last line
		// unterminated as the old one was.
		eol := "\n"
		if at > 0 {
			eol = lineEnding(lines[at-1])
		}
		terminated := line + eol
		return []lineEdit{{line: at, replace: &terminated, after: []string{inserted}}}, nil
	case s.srcVal.Kind != yaml.ScalarNode || s.srcVal.Line != s.srcKey.Line || !oneLineScalar(lines[s.srcVal.Line-1], s.srcVal):
		return nil, fmt.Errorf("scenario %q: its source is not a one-line value", s.idVal.Value)
	case to != "":
		at := s.srcVal.Line - 1
		replaced, err := replaceScalar(lines[at], s.srcVal, to)
		if err != nil {
			return nil, fmt.Errorf("scenario %q: %w", s.idVal.Value, err)
		}
		return []lineEdit{{line: at, replace: &replaced}}, nil
	}
	at := s.srcKey.Line - 1
	line := lines[at]
	prefix, ok := columnPrefix(line, s.srcKey.Column)
	if !ok {
		return nil, fmt.Errorf("scenario %q: unexpected source line", s.idVal.Value)
	}
	edits := []lineEdit{{line: at, remove: true}}
	if strings.TrimSpace(prefix) != "" {
		// "- source: x" opens the item; the next key takes over the dash.
		next := s.afterSource
		if next == nil || next.Line <= s.srcKey.Line || next.Column != s.srcKey.Column {
			return nil, fmt.Errorf("scenario %q: cannot remove the source that opens the item", s.idVal.Value)
		}
		nextLine := lines[next.Line-1]
		rest, ok := columnPrefix(nextLine, next.Column)
		if !ok || strings.TrimSpace(rest) != "" {
			return nil, fmt.Errorf("scenario %q: unexpected line after source", s.idVal.Value)
		}
		moved := prefix + nextLine[len(rest):]
		edits = append(edits, lineEdit{line: next.Line - 1, replace: &moved})
	}
	return edits, nil
}

// columnPrefix is the text of line before a 1-based character column.
func columnPrefix(line string, column int) (string, bool) {
	offset := 0
	for i := 1; i < column; i++ {
		if offset >= len(line) {
			return "", false
		}
		_, size := utf8.DecodeRuneInString(line[offset:])
		offset += size
	}
	return line[:offset], true
}

func lineEnding(line string) string {
	if strings.HasSuffix(line, "\r\n") {
		return "\r\n"
	}
	return "\n"
}

// scalarToken is how a one-line scalar of value's style is written.
func scalarToken(value *yaml.Node) (string, bool) {
	switch {
	case value.Style&yaml.SingleQuotedStyle != 0:
		return "'" + strings.ReplaceAll(value.Value, "'", "''") + "'", true
	case value.Style&yaml.DoubleQuotedStyle != 0:
		return `"` + value.Value + `"`, true
	case value.Style == 0:
		return value.Value, true
	}
	return "", false
}

// oneLineScalar reports whether the whole scalar sits on line: its token at
// its column, followed by nothing but spacing and an optional comment.
// Literal and folded block scalars, and plain or quoted scalars continued on
// the next line, are not.
func oneLineScalar(line string, value *yaml.Node) bool {
	token, ok := scalarToken(value)
	if !ok || value.Kind != yaml.ScalarNode {
		return false
	}
	prefix, ok := columnPrefix(line, value.Column)
	if !ok {
		return false
	}
	rest := line[len(prefix):]
	if !strings.HasPrefix(rest, token) {
		return false
	}
	after := strings.TrimRight(rest[len(token):], " \t\r\n")
	return after == "" || strings.HasPrefix(strings.TrimLeft(after, " \t"), "#") && after != strings.TrimLeft(after, " \t")
}

// replaceScalar swaps the value token on its line for to, in the same quoting
// style, leaving everything around it — including a trailing comment — alone.
func replaceScalar(line string, value *yaml.Node, to string) (string, error) {
	prefix, ok := columnPrefix(line, value.Column)
	if !ok {
		return "", fmt.Errorf("unexpected source line")
	}
	token, ok := scalarToken(value)
	if !ok {
		return "", fmt.Errorf("unsupported source value style")
	}
	replacement := to
	switch {
	case value.Style&yaml.SingleQuotedStyle != 0:
		replacement = "'" + to + "'"
	case value.Style&yaml.DoubleQuotedStyle != 0:
		replacement = `"` + to + `"`
	}
	rest := line[len(prefix):]
	if !strings.HasPrefix(rest, token) {
		return "", fmt.Errorf("source value is not where the record says")
	}
	return prefix + replacement + rest[len(token):], nil
}

// SetSource returns the record with the scenario's source set to to, or
// removed for none. The rest of the file is unchanged byte for byte.
func SetSource(data []byte, scenario, to string) ([]byte, error) {
	s, err := FindScenario(data, scenario)
	if err != nil {
		return nil, err
	}
	lines := splitLines(data)
	edits, err := sourceEdits(lines, s, to)
	if err != nil {
		return nil, err
	}
	var out strings.Builder
	for _, op := range align(lines, edits) {
		if op.kind != '-' {
			out.WriteString(op.text)
		}
	}
	return []byte(out.String()), nil
}

// diffOp is one line of an aligned old/new file pair.
type diffOp struct {
	kind byte // ' ', '-', '+'
	text string
}

// align lays the edits over the original lines as a line-by-line diff.
func align(lines []string, edits []lineEdit) []diffOp {
	byLine := map[int][]lineEdit{}
	for _, edit := range edits {
		byLine[edit.line] = append(byLine[edit.line], edit)
	}
	ops := make([]diffOp, 0, len(lines)+len(edits))
	for i, line := range lines {
		kept := true
		var replacement *string
		var after []string
		for _, edit := range byLine[i] {
			if edit.remove {
				kept = false
			}
			if edit.replace != nil {
				replacement = edit.replace
			}
			after = append(after, edit.after...)
		}
		switch {
		case !kept:
			ops = append(ops, diffOp{'-', line})
		case replacement != nil && *replacement != line:
			ops = append(ops, diffOp{'-', line}, diffOp{'+', *replacement})
		default:
			ops = append(ops, diffOp{' ', line})
		}
		for _, text := range after {
			ops = append(ops, diffOp{'+', text})
		}
	}
	return ops
}

// unifiedDiff renders aligned lines as git-style hunks with three lines of
// context.
func unifiedDiff(path string, ops []diffOp) string {
	const context = 3
	var changed []int
	for i, op := range ops {
		if op.kind != ' ' {
			changed = append(changed, i)
		}
	}
	if len(changed) == 0 {
		return ""
	}
	var out strings.Builder
	fmt.Fprintf(&out, "diff --git a/%s b/%s\n--- a/%s\n+++ b/%s\n", path, path, path, path)
	// Line numbers before each op, in the old and new file.
	oldAt, newAt := make([]int, len(ops)+1), make([]int, len(ops)+1)
	for i, op := range ops {
		oldAt[i+1], newAt[i+1] = oldAt[i], newAt[i]
		if op.kind != '+' {
			oldAt[i+1]++
		}
		if op.kind != '-' {
			newAt[i+1]++
		}
	}
	for k := 0; k < len(changed); {
		start := max(changed[k]-context, 0)
		end := changed[k]
		for k < len(changed) && changed[k] <= end+2*context {
			end = changed[k]
			k++
		}
		end = min(end+context, len(ops)-1)
		oldCount, newCount := oldAt[end+1]-oldAt[start], newAt[end+1]-newAt[start]
		fmt.Fprintf(&out, "@@ -%s +%s @@\n", hunkRange(oldAt[start], oldCount), hunkRange(newAt[start], newCount))
		for _, op := range ops[start : end+1] {
			out.WriteByte(op.kind)
			out.WriteString(op.text)
			if !strings.HasSuffix(op.text, "\n") {
				out.WriteString("\n\\ No newline at end of file\n")
			}
		}
	}
	return out.String()
}

// hunkRange is "start,count" with a 1-based start; an empty range names the
// line before it, as git does.
func hunkRange(before, count int) string {
	if count == 0 {
		return fmt.Sprintf("%d,0", before)
	}
	return fmt.Sprintf("%d,%d", before+1, count)
}
