# DMN regression corpus

The links below pin the upstream fixtures. The TCK copies end with a single
newline. The linked license files reproduce the upstream licenses.

| Fixture                                   | Upstream path                                                                                                                                                                                                                           | License                                    |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `camunda-modeler/diagram.dmn`             | [`client/test/bpmn-io-modelers/dmn/diagram.dmn`](https://github.com/camunda/camunda-modeler/blob/9d37286ef346cb96f1f1448367bbad5360f914d5/client/test/bpmn-io-modelers/dmn/diagram.dmn)                                                 | [Camunda Modeler license][camunda-license] |
| `camunda-modeler/invoice.dmn`             | [`test/e2e/fixtures/deploy/invoice.dmn`](https://github.com/camunda/camunda-modeler/blob/9d37286ef346cb96f1f1448367bbad5360f914d5/test/e2e/fixtures/deploy/invoice.dmn)                                                                 | [Camunda Modeler license][camunda-license] |
| `camunda-modeler/decision-table-rows.dmn` | [`test/e2e/fixtures/decision-table-rows.dmn`](https://github.com/camunda/camunda-modeler/blob/9d37286ef346cb96f1f1448367bbad5360f914d5/test/e2e/fixtures/decision-table-rows.dmn)                                                       | [Camunda Modeler license][camunda-license] |
| `tck/0017-tableTests.dmn`                 | [`TestCases/compliance-level-3/0017-tableTests/0017-tableTests.dmn`](https://github.com/dmn-tck/tck/blob/22f109c37cb55d5ac9bc84feaa1bb51b156f76ba/TestCases/compliance-level-3/0017-tableTests/0017-tableTests.dmn)                     | [Apache-2.0][tck-license]                  |
| `tck/0008-listGen.dmn`                    | [`TestCases/compliance-level-3/0008-listGen/0008-listGen.dmn`](https://github.com/dmn-tck/tck/blob/22f109c37cb55d5ac9bc84feaa1bb51b156f76ba/TestCases/compliance-level-3/0008-listGen/0008-listGen.dmn)                                 | [Apache-2.0][tck-license]                  |
| `tck/0108-first-hitpolicy.dmn`            | [`TestCases/compliance-level-2/0108-first-hitpolicy/0108-first-hitpolicy.dmn`](https://github.com/dmn-tck/tck/blob/22f109c37cb55d5ac9bc84feaa1bb51b156f76ba/TestCases/compliance-level-2/0108-first-hitpolicy/0108-first-hitpolicy.dmn) | [Apache-2.0][tck-license]                  |

The expected classifications in `decisions.tsv` were assigned from the XML
and the supported table subset. A decision with no logic is shown. A decision
with unsupported logic or an incomplete table is shown with a reason. Analyzed
tables use supported policies, simple typed inputs, and literal outputs.

[camunda-license]: ../../../../../../THIRD_PARTY_LICENSES/test-fixtures/camunda-modeler/LICENSE
[tck-license]: tck/LICENSE-ASL-2.0.txt
