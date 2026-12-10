package engine

import (
	"fmt"
	"html"
	"strings"
	"unicode/utf8"
)

// SVGVersion identifies the standalone rendering format in the export manifest.
const SVGVersion = "1"

const (
	svgMargin     = 16
	svgLineHeight = 19
	svgCellPad    = 10
	svgGlyphWidth = 14
	svgMaxRunes   = 42
)

// @facet: customization/documents/model-rendering
// @facet-role: related

// RenderSVG draws the decision's parsed table, also returned by Inspect to
// Atlas. Analysis support does not affect whether the table can be displayed.
func RenderSVG(decision Decision) (string, error) {
	if decision.Table == nil {
		return "", fmt.Errorf("decision %q has no decision table", decision.ID)
	}
	if len(decision.Diagnostics) > 0 && decision.Diagnostics[0].Code == codeDecisionID {
		return "", fmt.Errorf("decision %q: %s", decision.ID, decision.Diagnostics[0].Message)
	}
	table := decision.Table
	title := decision.Name
	if title == "" {
		title = decision.ID
	}
	rows := svgRows(table)
	widths := make([]int, len(rows[0]))
	for i := range widths {
		widths[i] = 2 * svgCellPad
	}
	heights := make([]int, len(rows))
	for i, row := range rows {
		heights[i] = 2*svgCellPad + svgLineHeight
		for j, cell := range row {
			for _, line := range cell {
				widths[j] = max(widths[j], 2*svgCellPad+svgGlyphWidth*utf8.RuneCountInString(line))
			}
			heights[i] = max(heights[i], 2*svgCellPad+len(cell)*svgLineHeight)
		}
	}
	tableWidth := sumSVGWidths(widths)
	totalWidth := max(tableWidth, 220)
	widths[len(widths)-1] += totalWidth - tableWidth
	titleLines := svgLines(title, min(totalWidth/svgGlyphWidth, svgMaxRunes))
	policyLines := svgLines(table.Policy, min(totalWidth/svgGlyphWidth, svgMaxRunes))
	y := svgMargin + (len(titleLines)+len(policyLines))*svgLineHeight + svgCellPad
	height := y + svgMargin
	for _, rowHeight := range heights {
		height += rowHeight
	}
	width := totalWidth + 2*svgMargin
	var w strings.Builder
	fmt.Fprintf(&w, `<svg xmlns="http://www.w3.org/2000/svg" role="img" viewBox="0 0 %d %d" width="%d" height="%d" font-family="monospace" font-size="13" fill="#182230">`, width, height, width, height)
	fmt.Fprintf(&w, "<title>%s</title>", html.EscapeString(title))
	fmt.Fprintf(&w, `<rect width="%d" height="%d" fill="#fff"/>`, width, height)
	svgText(&w, svgMargin, svgMargin+14, "700", titleLines)
	svgText(&w, svgMargin, svgMargin+14+len(titleLines)*svgLineHeight, "400", policyLines)
	for i, row := range rows {
		x := svgMargin
		fill, weight := "#fff", "400"
		if i == 0 {
			fill, weight = "#e8eef5", "700"
		} else if i%2 == 0 {
			fill = "#f6f8fa"
		}
		for j, cell := range row {
			fmt.Fprintf(&w, `<rect x="%d" y="%d" width="%d" height="%d" fill="%s" stroke="#c5cfda"/>`, x, y, widths[j], heights[i], fill)
			svgText(&w, x+svgCellPad, y+svgCellPad+14, weight, cell)
			x += widths[j]
		}
		y += heights[i]
	}
	w.WriteString("</svg>\n")
	return w.String(), nil
}

func sumSVGWidths(widths []int) int {
	total := 0
	for _, width := range widths {
		total += width
	}
	return total
}

func svgRows(table *Table) [][][]string {
	inputCount, outputCount := len(table.Inputs), len(table.Outputs)
	for _, rule := range table.Rules {
		inputCount = max(inputCount, len(rule.Inputs))
		outputCount = max(outputCount, len(rule.Outputs))
	}
	makeRow := func(label string) [][]string {
		row := make([][]string, 1+inputCount+outputCount)
		row[0] = svgLines(label, svgMaxRunes)
		return row
	}
	header := makeRow("Rule")
	for i, in := range table.Inputs {
		label := in.Expression.Text
		if in.Values.Text != "" {
			label += " (" + in.Values.Text + ")"
		}
		header[1+i] = svgLines(label, svgMaxRunes)
	}
	for i, out := range table.Outputs {
		header[1+inputCount+i] = svgLines(out.Name, svgMaxRunes)
	}

	rows := make([][][]string, 1, 1+len(table.Rules))
	rows[0] = header
	for _, rule := range table.Rules {
		row := makeRow(rule.ID)
		for i, entry := range rule.Inputs {
			row[1+i] = svgLines(entry.Text, svgMaxRunes)
		}
		for i, entry := range rule.Outputs {
			row[1+inputCount+i] = svgLines(entry.Text, svgMaxRunes)
		}
		rows = append(rows, row)
	}
	return rows
}

func svgLines(text string, limit int) []string {
	var lines []string
	for _, line := range strings.Split(text, "\n") {
		runes := []rune(line)
		for len(runes) > limit {
			lines = append(lines, string(runes[:limit]))
			runes = runes[limit:]
		}
		lines = append(lines, string(runes))
	}
	return lines
}

func svgText(w *strings.Builder, x, y int, weight string, lines []string) {
	for i, line := range lines {
		if line != "" {
			fmt.Fprintf(w, `<text x="%d" y="%d" font-weight="%s" xml:space="preserve">%s</text>`, x, y+i*svgLineHeight, weight, html.EscapeString(line))
		}
	}
}
