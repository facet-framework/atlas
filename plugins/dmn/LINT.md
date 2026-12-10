# DMN model lint

Run `facet lint` with the bundled Atlas CLI to check `contract.business_rules`.
The model path is relative to the project root and must be under
`dmn.directory` (default `rules`).

| Code     | Finding                                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------- |
| DMN-L001 | The model file is missing or outside the configured reads.                                                                |
| DMN-L002 | The model XML cannot be read as DMN.                                                                                      |
| DMN-L003 | The element ID fails to identify a unique decision.                                                                       |
| DMN-L004 | A completeness claim failed because analysis was unavailable or found a gap (DMN-F001) or conflict (DMN-F002).            |
| DMN-L005 | In registry mode, a retained element lost a DMN shape or edge or its existing extension content changed relative to HEAD. |

The CLI includes the record ID and project-relative model path with the
element ID. Reference errors can include the previous element name from Git.
Roundtrip findings for a model without any references use `(unlinked)` in the
record field.
