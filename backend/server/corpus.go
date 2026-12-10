package server

import (
	"github.com/facet-framework/atlas/backend/recordext"
	"github.com/facet-framework/core/corpus"
	"github.com/facet-framework/core/registry"
)

// The HTTP reader and CLI snapshots share one corpus model and builder.
// Aliases preserve the reader package's existing API while serialization and
// source scanning remain independent of HTTP and embedded browser assets.
type (
	Corpus        = corpus.Corpus
	GlossaryGroup = corpus.GlossaryGroup
	Scan          = corpus.Scan
	ScannedFile   = corpus.ScannedFile
	Anchor        = corpus.Anchor
	Orphan        = corpus.Orphan
	Status        = corpus.Status
	Report        = corpus.Report
)

// Build reads the registry using the shared snapshot builder and moves record
// extensions out of the records, as the registry's `extensions` configuration
// declares them (see ReaderCorpus).
func Build(reg facet.Registry, report Report) (*ReaderCorpus, error) {
	built, err := corpus.Build(reg, report)
	if err != nil {
		return nil, err
	}
	// Atlas sorts the dotted files itself, so Core's own extensions give way
	// to the split below and the corpus carries one "recordExtensions".
	built.RecordExtensions = nil
	if err := recordext.AddDottedFiles(reg, built.Records); err != nil {
		return nil, err
	}
	config, configProblems := readExtensionConfig(built.Facetrc, reg.Name)
	extensions, problems := splitRecordExtensions(built.Records, config)
	problems = append(configProblems, problems...)
	if len(extensions) > 0 || len(problems) > 0 {
		built.Index = recordIndex(built.Records)
	}
	return &ReaderCorpus{Corpus: built, RecordExtensions: extensions, ExtensionErrors: problems, Config: config}, nil
}
