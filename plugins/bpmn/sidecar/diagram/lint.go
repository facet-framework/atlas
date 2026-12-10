package diagram

import "github.com/facet-framework/atlas/plugins/shared/modellint"

func LintIndex(source string) (modellint.Index, error) {
	return modellint.Inspect(source, modellint.Format{
		ModelNamespace: func(ns string) bool { return ns == nsModel },
		DINamespace:    func(ns string) bool { return ns == nsBPMNDI },
		Shape:          "BPMNShape", Edge: "BPMNEdge", DIReference: "bpmnElement",
		CharsetReader: xmlCharsetReader,
	})
}

func IsProcessTarget(kind string) bool {
	switch kind {
	case "process", "participant", "choreographyTask", "subChoreography", "callChoreography", "implicitThrowEvent":
		return true
	}
	return isActivity(kind) || eventKinds[kind] || gatewaySymbols[kind] != ""
}
