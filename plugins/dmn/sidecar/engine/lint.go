package engine

import "github.com/facet-framework/atlas/plugins/shared/modellint"

func LintIndex(source string) (modellint.Index, error) {
	return modellint.Inspect(source, modellint.Format{
		ModelNamespace: modelNamespace,
		DINamespace: func(ns string) bool {
			switch ns {
			case "http://www.omg.org/spec/DMN/20180521/DMNDI/",
				"https://www.omg.org/spec/DMN/20191111/DMNDI/",
				"https://www.omg.org/spec/DMN/20211108/DMNDI/",
				"https://www.omg.org/spec/DMN/20230324/DMNDI/":
				return true
			}
			return false
		},
		Shape: "DMNShape", Edge: "DMNEdge", DIReference: "dmnElementRef",
	})
}
