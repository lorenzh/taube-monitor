# Changelog

## 0.11.1

<!-- release-pr patch 6ac00fb8d47c7aea35de691e57716aa10fe8034c 1decf9b17c8b9c37ed7334ae42f12a6060e28ca2 -->

## Documentation

- rewrite the README and the guides in plainer words \(#175\) (a657d4bd)

## Refactoring

- **shared** · merge the duration helpers into src/shared/time-format \(#178\) (6ac00fb8)

## 0.11.0

<!-- release-pr minor 421c81d1829f859a0604af7b0868ef82a670ff44 bb8ad6df7aebbbe1653a0a16e19100eff25ee524 -->

## Features

- **details** · show repository provenance and result delivery \(#164\) (20dd4f62)
- **list** · add an optional context column \(#166\) (3fae408b)
- **details** · show adapter-reported session costs \(#167\) (8899c947)
- **list** · mark quiet running sessions \(#168\) (21de82de)
- **monitor** · follow local workflows and sessions on connected hosts \(#170\) (2917f28f)

## Bug fixes

- run with Node.js without Bun \(#161\) (cd93805b)
- **turns** · accept additive lifecycle events at the stream boundary \(#162\) (0b3e3471)
- **details** · keep the scroll position when a follow-up run starts \(#163\) (802c6bad)
- **terminal** · drop separator spaces at soft wraps \(#165\) (8c917b1d)
- **details** · show facts when only the header spacer remains \(#169\) (e4ed1b25)

## Documentation

- **monitor** · explain host filters and linked timelines \(#171\) (421c81d1)

## Refactoring

- **state** · extract session ordering, grouping and lineage \(#160\) (9e9e88fd)

## 0.10.0

<!-- release-pr minor c246666fac864b69af546d4de5b908fcfe4be258 959e0fccf2b94c381373be3aad727dbd53446ea3 -->

## Features

- **monitor** · aggregate sessions across remote hosts (fe158128)

## Bug fixes

- **monitor** · leave run timing blank when stopped before admission (d1da9ec7)

## Documentation

- rework the README with a tour and fresh screenshots \(#113\) (bfc9100b)
- remove the Claude Code plugin from the README \(#114\) (8238f94e)
- separate user and development docs, split the monitor guide and add architecture and troubleshooting \(#123\) (9d2e9286)
- link taube.losoft.dev from the README \(#124\) (455f92ef)
- **compatibility** · define Taube support and release order \(#129\) (165f74f3)
- **structure** · drop the comment-every-export rule \(#141\) (c7c9dfb9)
- explain remote sessions, run timing and Taube compatibility \(#158\) (c246666f)

## Refactoring

- take the session stream types from the Taube stream contract \(#125\) (fa636017)
- **taube** · parse unknown Taube values in one module for both readers \(#146\) (8c5a50db)

## Tests

- **lint** · fail when a Biome exception list grows \(#142\) (6b7fb990)

## Build

- **lint** · enforce the code structure rules with Biome \(#130\) (33022467)
- **ts** · enable erasableSyntaxOnly and drop the parameter property \(#144\) (a409e274)

## Continuous integration

- depend on Taube next and pin the latest release when publishing \(#126\) (f7eaeb38)
- **test** · run the plugin hook tests and guard the test root \(#145\) (af0208ed)

## 0.9.1

<!-- release-pr patch 937d84045af5059569ecc2656598f54c95f3bff9 f437d03a7a21b694b67b7eddeaeb5960ba31c03c -->

## Bug fixes

- **details** · scroll past the first and last timeline items \(#109\) (937d8404)

## 0.9.0

<!-- release-pr minor f5d1700f8acee50b0b50cc1b9adc462b1049e0e2 2e41123c18497b92bc0d13e3ad875d6e2eb8217e -->

## Features

- show queued sessions from the Taube session queue \(#86\) (2cccc4d6)
- show the git worktree of a session in the list and the details \(#88\) (d537f1fa)
- **list** · show group dispatches in the session list \(#94\) (b1e3dea0)
- **details** · add a group details page with overview and compare views \(#95\) (a51f323d)
- **details** · link session details to their group member \(#97\) (22c938de)
- **details** · open at the latest event and show session facts in a footer \(#98\) (8ab8f0a9)
- reply from session details and view permission requests \(#102\) (ab15a817)
- show interrupted turns and offer interrupt-and-send \(#103\) (3fcdf610)

## Bug fixes

- **list** · show the alias of a single session in the grouped list \(#105\) (3d3a32d7)

## Documentation

- **design** · add the group and worktree screen mockups \(#70\) (815c255e)
- **release** · approve CI on the release PR before merging \(#76\) (97366794)
- **release** · check docs, skills and README before a release \(#77\) (2c9e9bba)
- **design** · add the caller question and progress mockups \(#93\) (977458e8)
- describe the 0.9.0 features and correct the key reference \(#106\) (f5d1700f)

## Refactoring

- **dashboard** · bring cognitive complexity of the terminal UI to 15 or less \(#82\) (f7ce109c)
- **monitor** · bring cognitive complexity of session data and CLI to 15 or less \(#83\) (79514161)
- **plugin** · bring cognitive complexity of plugin hooks and tests to 15 or less \(#84\) (832dfe3e)

## Chores

- **lint** · limit cognitive complexity to 15 with Biome \(#85\) (c42e2a8c)

## 0.8.1

<!-- release-pr patch d2cf7edf0800d11b9f45b4b42c046decdcc4e9f2 cea71b0c7d53c8c29d8794e549e9d3780220153c -->

## Bug fixes

- **monitor** · skip unknown watch events during live and offline playback \(#63\) (9ca9d413)
- **timeline** · trim trailing blank rows before counting prompt lines \(#64\) (1c2ece41)

## Documentation

- **design** · add the workflow screen mockups \(#62\) (591b587c)
- clarify monitor modes, reports and plugin controls \(#65\) (d2cf7edf)

## 0.8.0

<!-- release-pr minor 97e46c3fb638f2c980ad3226b2101855d76336df 6fa2188cb5f6f18b77c79e95dfa10a4eb21bea70 -->

## Features

- **details** · show session activity as a continuous timeline (97e46c3f)

## Bug fixes

- **deps** · bundle Taube 0.5.0 \(#52\) (b29115a0)

## 0.7.2

<!-- release-pr patch b3be38c652e5615d07747fe45a7d63136a26bf97 6555fa955fc342e328f1b40ca267f039e0ed5318 -->

## Bug fixes

- group resumes across renamed Taube targets \(#41\) (5cc51fb7)
- keep watching unknown session statuses \(#43\) (a9911d36)
- **plugin** · show sessions with unknown statuses \(#47\) (02f2624c)

## Documentation

- make the README friendlier for new users \(#44\) (2dcf139c)

## Build

- **deps** · accept Taube patch releases from 0.4.1 \(#50\) (b3be38c6)

## Continuous integration

- **release** · skip checks for empty release drafts \(#42\) (f5628eeb)

## Chores

- add a TypeScript check \(#48\) (05879b51)

## 0.7.1

<!-- release-pr patch f546816dedd86b49816caf80a13e7640769ab59b 3aa0be4e5e4d778321043b9a99f119f55eb62937 -->

## Build

- **deps** · bump @losoft/taube to 0.3.0 \(#38\) (f546816d)

## 0.7.0

<!-- release-pr minor af15dcd6fd968dcaf9b39b130ea04f343b5c58ef 150ecf906588b79509f4be26614725e0f32c2a47 -->

## Features

- follow live answers and add Shift+↑/↓ jumps in details \(#29\) (68198552)
- pin a compact session header and step between sessions in details \(#31\) (f5af94cb)

## Bug fixes

- open the running turn and indent turn bodies in session details \(#25\) (368a62bf)

## Documentation

- slim AGENTS.md and move release steps to docs/releasing.md \(#33\) (af15dcd6)

## Continuous integration

- publish every merge to main under the next dist-tag \(#26\) (9a8c6136)
- publish next builds nightly or on demand \(#32\) (9bc3504e)

## 0.6.1

<!-- release-pr patch 1fde2af2b32c8c5feaace25c4eb3f5b5b04ccfef 21b56dc298cefbf914e1d4fee42e4e79a0afce7c -->

## Bug fixes

- resolve Taube CLI from the monitor package (1fde2af2)

## Documentation

- document message headers, model columns, and date format \(#20\) (6a070375)
- add the Taube dove logo \(#21\) (a8a6d06b)

## 0.6.0

<!-- release-pr minor cd89b4e305ce52e222f4a692ef995619e32a9e48 adc685751825b086268575e7684d3bf6258b0699 -->

## Features

- show resumed runs in one conversation \(#15\) (f599d336)
- stop a running session from the monitor \(#16\) (e1cd4544)
- improve session details and model visibility \(#18\) (cd89b4e3)

## Documentation

- add GitHub community standards (e01aca44)
- add npm, CI and license badges \(#12\) (90aee003)

## Continuous integration

- prepare releases in a dedicated pull request (2c922db4)
- restore automatic conventional PR title checks (2e2f876c)

