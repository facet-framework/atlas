package recordext

import (
	"io/fs"

	facet "github.com/facet-framework/core/registry"
)

// AddDottedFiles puts every dotted file `<stem>.<suffix>.yaml` below the
// registry's record directories into records, keyed by corpus path, so that
// Split sorts it like any other file.
//
// Core's corpus leaves dotted files out of its records and carries only the
// extensions its own configuration declares for records that exist. An
// undeclared suffix or an extension without its record would then vanish
// without a word; the reader reports both instead.
func AddDottedFiles(reg facet.Registry, records map[string]string) error {
	for _, category := range facet.Categories {
		dir := reg.CategoryDir(category)
		if st, err := reg.StatReadPath(dir); err != nil || !st.IsDir() {
			continue
		}
		err := reg.WalkReadPath(dir, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.IsDir() {
				return nil
			}
			rel := reg.Rel(path)
			if _, _, dotted := MainOf(rel); !dotted {
				return nil
			}
			if _, present := records[rel]; present {
				return nil
			}
			// The same read Core uses for its own records and extensions: a
			// regular file inside the repository and no larger than
			// facet.MaxRecordBytes. A FIFO named like an extension would
			// otherwise block the corpus, and a link out of the repository
			// would carry a foreign file into the reader.
			data, err := reg.ReadRecordFile(path)
			if err != nil {
				return err
			}
			records[rel] = string(data)
			return nil
		})
		if err != nil {
			return err
		}
	}
	return nil
}
