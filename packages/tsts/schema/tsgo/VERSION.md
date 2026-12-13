# TS-Go Schema Pin

TSTS vendors the TS-Go AST schema as the exact frontend contract.

| Field | Value |
| --- | --- |
| Upstream | `microsoft/typescript-go` |
| Commit | `c78d39e7075b4fc641b12b1f35d905c54cdc13ef` |
| `ast.json` SHA-256 | `9259791a628105b1ed375a1a69f2002ad478f10e60ae68e01e5527e0fe619546` |
| `ast.schema.json` SHA-256 | `c614df46892e8623fcb4ba9d2cbdc4da2537af140674776f3dbb78e96cdf16d2` |
| `nodeflags.go` SHA-256 | `8be5737c5cfe5478fcef3f0b50847d7ca4045157a6d039ffaac658977a181dc2` |
| `symbolflags.go` SHA-256 | `eb2c56aac8513ac676f48313eb5c3fa65ba90990474b7e873ff9ec6cdb35ebca` |

## Print output

The sole output contract is Microsoft/TypeScript `9cb19ed126c7a88004cb64ef52b2ecbf26f56b42`. The checker and target use the frontend AST above. The encoder consumes that AST directly and emits only the printer's current protocol. Source and wire kind ordinals and child slots are not interchangeable. Generate the dispatch by schema name and derive presence, order and requiredness from the print schema. Reject unrepresentable nodes; never invent missing children.

| Input | Upstream | SHA-256 |
| --- | --- | --- |
| `print/ast.json` | `tools/scripts/tsc/ast.json` | `073c96acf708431c03680aa977769794502015edce68ecd5078ee2f694cc4628` |
| `protocol.ts` | `packages/typescript/src/api/node/protocol.ts` | `d7561495e70cc4ca02c2765d5fff65400407e4fdba29085e4fc413ae076855d5` |

## Policy

- Generate AST contract code from these inputs; schema drift is a hard failure.
- Compare frontend inputs to the checked-out frontend source and printer inputs to their exact digests. Assembly compares printer inputs to the selected Microsoft checkout.
- Update the contract, regenerate the affected artifacts and test real current printing together.
