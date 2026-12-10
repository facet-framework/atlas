# BPMN model lint

Run `facet lint` with the bundled Atlas CLI to check `contract.processes`.
The model path is relative to the project root and must be under
`bpmn.directory` (default `docs/bpmn`).

| Code      | Finding                                                                                                                    |
| --------- | -------------------------------------------------------------------------------------------------------------------------- |
| BPMN-L001 | The model file is missing or outside the configured reads.                                                                 |
| BPMN-L002 | The model XML cannot be read as BPMN.                                                                                      |
| BPMN-L003 | The element ID fails to identify a unique process, participant, subprocess or flow node.                                   |
| BPMN-L004 | The reference targets a lane.                                                                                              |
| BPMN-L005 | In registry mode, a retained element lost a BPMN shape or edge or its existing extension content changed relative to HEAD. |

The CLI includes the record ID and project-relative model path with the
element ID. Reference errors can include the previous element name from Git.
Roundtrip findings for a model without any references use `(unlinked)` in the
record field.
