# The gateway: how a remote agent joins a Forma application

FORMA-521, for whoever builds the tickets of section 7 and for whoever decides whether to.
Nothing here is built. The modules it needs are in [ARCHITECTURE.md](ARCHITECTURE.md) sections 7 and 8, the carriage of surfaces in [BRIDGE.md](BRIDGE.md), and the threats in [SECURITY.md](SECURITY.md). This file adds one crate and the rules it must keep.

A remote agent is an AG-UI endpoint that the application does not run in its own process: a service of another team, a product of another company, or a Python program beside the server.
A page of `forma-server` connects to its own origin only (`connect-src 'self'`, AS-9), so a browser cannot reach such an agent. AG-UI names no credential and says its security principles cannot be enforced on the wire (`1.0/index.mdx:98`, `basic/transports/index.mdx:33`). So a server stands between, and this file says what it does there.

## 1. What it is for, and when it is not needed

**When no gateway is needed.**

| Case | Use instead |
|---|---|
| The agent is Rust code in the application | `Run` and the model kit ([ARCHITECTURE.md](ARCHITECTURE.md) sections 7 and 8) |
| Only the model is remote | The model kit's `Provider`. A model's API is not an AG-UI agent |
| The remote service answers the server, not the person | An ordinary call from server code. Draw the result with `Surface` |
| The page is not a Forma page | It may reach the agent directly, under its own policy. That is not this design |

**When it is.** Three applications that a person would know:

| | An agent that another team runs | An agent that a company sells | An agent beside the application, in Python |
|---|---|---|---|
| Example | The billing team's assistant, inside the company's network | A travel desk that a vendor hosts | A LangGraph program in the same container |
| Address | A private one | A public one, over TLS | Loopback, plain HTTP |
| Needs from us: a credential | A token for each person, which the application makes | One key, which never leaves the server | None, or a shared secret |
| Needs from us: surfaces | In the application's own catalog | In the Basic Catalog, or the application's | Either |
| Needs from us: the person's words | Yes | Yes, and the person should know where they go | Yes |
| Usually wanted: what a person typed on its screens | Often | Only by decision of the application | Often |
| Usually wanted: page tools, state | Some | None | Some |
| Does not need | Cookies, the session, other conversations | The same, and the person's identity, address or language | A check of its certificate |
| Who answers for what it shows | The company | The vendor, under a contract | The application's own team |

All three are strangers in one sense: what they send was written by a model. The table decides how much the application lets each one ask for. It never decides whether their output is checked.

## 2. The decision

Each rule carries a mark:

| Mark | Whose rule |
|---|---|
| S | The standards' own text, under `spec/vendor/` |
| U | Upstream's convention: the A2UI middleware does it, no standard requires it ([BRIDGE.md](BRIDGE.md)) |
| C | A Forma contract that exists: `Run`, `ThreadStore`, `TrustPolicy`, `Validator`, `PageSurfaces`, the reader of `@getforma/ag-ui` |
| F | Ours, decided here |

Numbers have four sources. *Recorded*: the streams of real agents that upstream ships as fixtures, above all `adk-express-1.0-live.json` (`spec/vendor/ag-ui/upstream/middlewares/a2ui-middleware/__tests__/fixtures/`). *Read*: the public adapters and documentation of three agent frameworks, read in the parts that section 5.2 names, and not run. *Prototype*: scratch code over the two crates of this branch, on 2026-12-25, in Chrome on one machine. It is not merged. *Chosen*: judgment, with its reason.

**A remote agent is one more writer of a run.** (F)

1. The page talks to its own server, as every Forma page does. It cannot tell a remote agent from a local one, and it needs no new code.
2. The server asks the remote agent as an AG-UI client, with a request that it wrote itself from what it admitted and what it keeps. Nothing of the page's request is passed through as it came.
3. The server reads the answer as it reads a model: as data from a stranger. It writes its own run from it, through `Run`, `ThreadSink` and `PageSurfaces`. So every rule that holds for a local agent holds for a remote one, by the same code.
4. The address of an agent is written by the application when it starts. No part of a request is an address.

It is not a proxy. A proxy passes on one exchange. The gateway ends one exchange and opens another, and it is a full party to both: producer to the page, consumer to the agent.

**Cost if wrong.** Every event is read and written again, so the page never gets a byte that the agent chose the place of. That costs work for each event, and it means the gateway must know every event family it passes on. What it does not know yet, it leaves out (section 3.2). All of it sits in one crate that nothing else depends on. Without it, a page reaches no remote agent, as today.

## 3. One run

### 3.1 Step by step

| # | What happens | Done by | Mark |
|---|---|---|---|
| 1 | The page posts a run request to a route of its own origin | `createAgUiClient().run`, the bridge's `input()` | C |
| 2 | The server refuses a cross-site request, reads the body under its caps, loads the thread by owner and thread id, and applies the trust policy. A request that only asks for the thread again is answered from the store, and ends here | `RunRequest`, `TrustPolicy`, `ThreadStore` (AS-4, AS-13, AS-14, D31) | C |
| 3 | The route names one agent of the application's list. A thread belongs to the agent that began it: a request for it through another agent's route is refused with HTTP 409 and `THREAD_OF_ANOTHER_AGENT` | `Gateway::run` | F |
| 4 | The server reads what the page says of its surfaces: catalogs, a press, returned data. A press counts only if this thread's surface offers it | `PageRequest::read`, `decode_action` (AS-10) | C |
| 5 | The server writes the request for the agent (3.3), with ids it made itself | `relay.rs` | F |
| 6 | It resolves the agent's host, checks the address, connects, and sends. Any answer but `200` with `text/event-stream` ends the run | `connect.rs` (4.1) | F |
| 7 | It reads the answer under caps: lines, events, bytes, silence, time (4.3) | `forma_ag_ui::read` | F, with the reader's numbers |
| 8 | Each event is checked against the schema. What is unknown is dropped or stripped, what is known and wrong ends the run | `read_event` | S, `basic/processing.mdx:14-21` |
| 9 | Each event is passed on, rewritten or left out by its family (3.2). A surface is judged whole and written anew (4.4) | `relay.rs`, `surfaces.rs` | F |
| 10 | What is passed on goes through the run's guard, into the thread and to the page | `Run::emit`, `Sequencer`, `ThreadSink` (D18, D24) | C |
| 11 | The run ends as the agent's run ended: finished, interrupted, cancelled. A failure of any kind ends it with a code and a fixed sentence (4.3) | `Run::complete`, `interrupt`, `cancel`, `fail` | C |
| 12 | The page reads the stream as any other: bounded, ordered, validated again, written as text nodes | `@getforma/ag-ui`, `@getforma/a2ui` (B2) | C |

B2 does not change. The page checks what the gateway wrote, as it checks our own server, so a mistake in the gateway does not become script in the page.

### 3.2 What the agent sends, and what the page gets

| From the agent | To the page | Why | Mark |
|---|---|---|---|
| `RUN_STARTED` | Not sent on. Our run has its own, with the page's ids and the version `1.0`. The agent's ids must be those it was asked with, or the run ends. A missing version is read as 1.0, with a warning | `basic/run-input.mdx:20`. `basic/versioning.mdx:100`: a party that translates declares what it emits | S |
| `RUN_FINISHED` | Ours, with the agent's outcome and usage. A question goes out under an id that our server made (3.5). `result` is not sent on | The result of a run reaches page code as a value. An application may trust that value from its own agent | F |
| `RUN_ERROR` | Ours, with a fixed code and sentence. What the agent wrote goes to the server's log | AS-8. One adapter puts the text of its exception there (section 5) | C |
| Text messages and chunks | Sent on, if the role is `assistant` or absent. Another role is left out | A message with the role `user` would stand in the conversation as the person's words | F |
| Tool calls, chunks and results | Sent on. A call that names a page tool is sent on only if that tool was offered to this agent. Else the run ends | `events/tool-calls.mdx:213, 272`: what to do with a call that was not offered is the consumer's decision | S, F |
| `STATE_SNAPSHOT`, `STATE_DELTA` | Left out, unless the application gave a reader for this agent's state and the value passes it | A state goes back with every request, and one that the policy cannot read would refuse every later request of the thread (D19) | F |
| `MESSAGES_SNAPSHOT` | Never as it came. Until ticket G4 it is left out. Then it is written anew from the thread: only assistant, tool and reasoning messages with ids the thread does not hold are taken from it | A snapshot replaces the conversation by id. As it came, it could rewrite what the person said, and drop every surface (`events/state.mdx:46-49`) | F |
| An activity of the type `a2ui-surface` | Judged whole, then written by our server under its own activity id (4.4) | AS-2, AS-3, AS-5, AS-15, AS-25 | F |
| Any other activity | Left out | The page draws only what the application built it to draw | F |
| Steps | Sent on, without `metadata.forma` | That key is our server's voice to its own page | F |
| Reasoning | Left out, with a warning, until FORMA-522 (section 5) | `events/reasoning.mdx:75`: to drop it is to lose content, and that asks for a warning | S |
| The subagent lifecycle | Left out, with a warning, until FORMA-522. The tag `subagentRunId` on other events stays | `events/subagents.mdx:41`: attribution without the lifecycle is a valid stream | S |
| `CUSTOM` | Only a name that the application listed for this agent. Never a name that starts with `forma` | A page may act on a custom event of its own server. The same name from a stranger must not reach that code | F |
| `RAW`, and `rawEvent` on any event | Never | They hold what the agent's framework saw | F |
| An event of an unknown type | Dropped, with a warning | `basic/processing.mdx:14` | S |
| Comments and other SSE fields | Not sent on. Our response has its own keep-alive | AS-5 | C |
| A second run in one response | The run ends. A replay of history is not read: the thread is in our store | `events/lifecycle.mdx:192` allows it. We have no use for it | F |

What was left out is named to the page once, at the end of the run, in a `CUSTOM` event `forma.remote.refused` (F): `{"version": 1, "refused": [{"code": "DATA_MODEL_NOT_RETURNED", "surfaceId": "booking"}]}`. Codes and surface ids only, at most 32 entries. It is for the developer and the inspector, as `forma.input.dropped` is. A standard client ignores it.

### 3.3 What the agent is asked

| Member of the request | Value | From |
|---|---|---|
| `threadId` | 128 random bits, made at the thread's first run with this agent and kept with the thread before the agent is asked (`RunRequest::keep`, section 6) | The server (4.6) |
| `runId` | Made for each run | The server |
| `parentRunId` | Never sent. In the standard it names the run that spawned this one. One framework reads it as the run before (3.4) | S, `basic/run-input.mdx:24-25` |
| `protocolVersion` | `1.0` | S, `basic/versioning.mdx:77` |
| `messages` | The thread's own record: what the person said, as the policy admitted it, and what this agent's runs answered (`TrustedInput::history`). A call without a result goes as it is, see below. No activity message | C, and S: `basic/run-input.mdx:38, 54` |
| `tools` | The page tools that the application offered to this agent, with the application's descriptions. None by default | F |
| `context` | One entry that our server writes: the catalog of the page, with `protocolVersion: "1.0"`, in the form upstream's middleware reads ([BRIDGE.md](BRIDGE.md) 3.3). It is written from the server's own catalog document, never from the page's request. Then the entries of the page that the application listed for this agent, unaltered | U, AU-5 |
| `state` | The thread's state. `{}` when no reader was given | C |
| `forwardedProps` | The members that the application listed for this agent, each as the page sent it. `a2uiAction`, when our server took the press. `forma.a2ui.a2uiRendererDataModel`, only for an agent that may have it (AS-15). Never `forma.surface`, `forma.paint` or `forma.replay`: those are between the page and its server. Never `forma.a2ui.messages`, the error reports of the page: whether one is there can depend on data that the agent may not have ([SECURITY.md](SECURITY.md), section 10) | S for what is passed on (`basic/run-input.mdx:122-125`), F for the list |
| `resume` | The answers that the thread took, each sent once, under the ids of the agent (3.5) | C, F |

Nothing else of the page's request reaches the agent: no header, no cookie, no address, no owner key.

**`forwardedProps` is passed by member, and a member is never altered** (F). The standard says an intermediary must not alter it (S). A gateway that passed all of it would hand a browser a direct line to the agent. One adapter reads `forwardedProps.command.resume` as the answer to an interrupt (section 5), so a page could approve what nobody approved (AS-7). So the application lists the members for each agent, the default is none, and what is listed arrives as it was sent, `null` values included.

Three names cannot be listed: `command`, for the reason above, and `a2uiAction` and `forma`, which our server reads and writes itself. Listed, the second would pass on a press that `decode_action` never took (AS-10), and the third the data that the agent may not have (AS-15). `Gateway::agent` refuses such an entry when the server starts (section 6).

**No result is invented for a call that has none** (F). `TrustedInput::answered_history` adds one that says so. It was made for a model, which forgets. An agent that keeps a session takes it as real: for a call that waits for a person, that is an answer nobody gave, and for a page tool that is still at work, the true result comes second. *Read*: ADK takes a tool message for a pending call as its result. LangGraph closes the calls of a cancelled run by itself, and its source calls an answer to a call that is still live "a lie".

An agent that keeps nothing hands the history to its model, and many models refuse a call without a result. For such an agent the application says `RemoteAgent::keeps_nothing`. Then a call without a result gets the one of `answered_history`, except a call that an open question names, or one whose question this request answers. A page tool may still answer later: its result then stands in that place, and nothing remembers the other.

### 3.4 Who holds the thread

Both, and for different things.

| | Our store | The agent |
|---|---|---|
| Holds | What the page was shown: the conversation, the state, the surfaces, the open questions, what each surface offers | Whatever it likes: a checkpoint, a session, its own notes. All three frameworks of section 5 keep one, by thread id |
| Is the record for | The page: replay, a second tab, deletion, audit | Its own reasoning |
| Is asked by | Every request of the page | The gateway, in each run, with the whole conversation (S: `basic/run-input.mdx:38`) |

**Our store is the record of what a person saw. The agent's memory is its own business.** (F) We send the whole conversation each time, because the standard says a producer treats `messages` as the complete history. We never rely on the agent to remember, so an agent that was started again, or keeps nothing, still works. LangGraph's adapter and ADK's compare the history with what they hold, by message id, and add what is new.

**An agent that keeps the conversation and does not compare is not supported as it is configured** (F). *Read*: Microsoft documents two such set-ups. Its .NET server with hosted session persistence takes only the new messages, with the run before in `parentRunId`. Its Python server with a `snapshot_store` is shown with a client that sends only the newest message. Neither page says what becomes of a whole history. The likely result is a conversation that is stored twice, and we did not run it. So whoever runs such an agent leaves that persistence off. Without it the .NET server makes a new session for each request, and its documentation names the whole history as the way to go on. A setting that sends only what is new was not chosen: an agent that lost its session would then answer without the conversation, and nobody would see why. The cost is that such an agent's own memory cannot be used.

| What happens | Between the page and our server | Between our server and the agent |
|---|---|---|
| An answer to a question (resume) | The thread judges it: this thread asked, nobody answered yet (AS-7) | It goes to the agent once. If the agent did not get it, or did not say so, 3.5 says what follows |
| A page is loaded again (replay) | The thread, as snapshots (D31) | Nothing. *Prototype*: a reload made no call to the agent, and showed the conversation and the surface |
| A second tab | One run for a thread at a time. The other tab gets what it missed at the head of its next run (D31) | The agent sees one conversation, one run after the other |
| The person stops (cancel) | The response ends, and the run is saved as cancelled | The connection is closed. AG-UI has no message that cancels (`events/lifecycle.mdx:111`), so the agent has a truncated run and may work on. *Prototype*: the agent's side saw the close within 0.3 s of the press |
| The page loses its connection | As for any run: the work is dropped, and the next request paints in full ([BRIDGE.md](BRIDGE.md) 2.7) | The connection is closed, as for a stop |
| The agent's connection is lost | The run ends with `REMOTE_CUT`. What was delivered stays. A surface that was being written offers nothing | Not asked again by itself: a second request could do twice what the first did (`basic/transports/http-sse.mdx:53`) |
| A thread is deleted | Gone, with the id of the agent's thread | Still there, and out of reach: a new thread gets a new id. Whether the agent deletes is a matter of the contract with whoever runs it |

One thing follows that nobody can prevent: after a run that was cut, the agent may hold a message that the person never saw. Our record is then the smaller one, and it is the true one for the page.

### 3.5 An answer, until the agent has it

The page's thread counts a question as answered when the person answers. The agent may not have heard it: it was down, or the connection was cut. Then our thread waits for nothing, and the agent still waits. Nobody may be locked in between. (F)

**Each question goes to the page under an id of our server**, made for that run. The agent's own `Interrupt` is kept with the thread, and its id goes back in `resume`. So the agent may ask one question as often as it likes, as the standard allows (`basic/patterns/interrupt-resume.mdx:109-112`), and a yes fits only the asking that it was given to. `Thread::may_ask` stays as it is: it refuses an id that was used, and ours never is.

What the thread keeps of an answer, beside the question:

| State | When | The next run that asks the agent |
|---|---|---|
| Sent | From before the gateway connects (`RunRequest::keep`, section 6), and until a run of the agent ends by itself | Goes without the answer, also if the page gives it again. See the next table |
| Unsent | The run that carried it ended, and no byte of its request was written: no credential, no address passed, no connection, no TLS | Carries the answer only if the person's request gives the same one again, to every question of that asking (`TrustedInput::repeated_answers`). If the time of the question is over by then, it goes as `cancelled`: an expired question can only be given up (`basic/patterns/interrupt-resume.mdx:67-75`). For any other request the run goes without the answer, and that gives it up: it counts as sent from then on, also if this run does not reach the agent either |
| Gone, with the question | A run of the agent ended by itself: finished, interrupted or cancelled | As any run |

A server that stops in the middle leaves "sent", which is the careful one of the two. That the agent's `RUN_STARTED` came is no state of its own: an agent can fail behind it and still hold the question, and then needs the same ways out.

| A run without the answer | What the gateway does |
|---|---|
| The agent asks again | The person is asked again, under a new id |
| The agent refuses the run: the first event of its stream is `RUN_ERROR`, or the status is 400 or 422 | It raises the kept question itself, under a new id, and the run ends with it. *Read*: ADK, with its interrupt outcome on, refuses each run until the answer comes, and asks nothing. Not at 409: Microsoft's Python server gives it while an earlier run of the thread still works |
| The agent goes on | Nothing. It had the answer, or let go of the question |

**Why an unsent yes waits for the person.** They were told that the run failed. What they write next may be "No, stop. Do not delete it." *Read*: when a request holds an answer, LangGraph's adapter gives the graph that answer and not the new message. So a yes that the gateway sent by itself would do the thing, and the agent would not get the no. The person could not take it back either: the thread refuses a decline of a question that has an answer (`INTERRUPT_ANSWERED`). Without the answer the question is asked again under a new id, and that one can be declined. A person who still means yes presses once more: after a run that failed, the form stands again with what was entered.

**Why every question of the asking.** *Read*: ADK's adapter refuses a part of the answers. LangGraph's takes a single one for whatever is open.

**Why an answer is never sent twice.** *Read*: LangGraph's adapter applies a single answer to whatever question is open, and compares no id. If it had taken the first yes and asked the next question, the same yes again would approve what nobody read.

**Cost if wrong.** A person may be asked a second time for something that was done, if an agent acts on an answer, loses the connection, and refuses the next run for another reason. It is asked, not done: a second yes is the person's. And a person whose yes went nowhere, and who then writes something else, is asked again, also if the yes was still meant.

What this needs of the thread is there, and tested: `crates/forma-ag-ui/tests/thread_interrupts.rs` > "a_question_raised_again_under_a_new_id_takes_a_new_answer_and_a_failed_run_leaves_its_note"; "a_yes_that_went_nowhere_counts_again_only_when_the_page_gives_it_again". What is missing is one function, `RunRequest::keep`: `Run::keep` is saved when the run ends, and that is too late for "sent".

## 4. Trust

The remote agent is a stranger with a contract. The contract says what it is for. It does not make its output safe.

### 4.1 The address

| Rule | Stops | Mark |
|---|---|---|
| An agent's address is given to `RemoteAgent::new` when the server starts, and is parsed and judged once, by `Gateway::agent`. No function of the crate takes an address later. A route picks an agent by a name of the application's list | `"forwardedProps":{"agentUrl":"http://10.0.0.5:8080/admin"}` (AS-25, A24) | F |
| The scheme is `https`. `http` is taken only for `Network::Loopback` and `Network::Private`, and on `Private` not together with a credential, unless the application says `credentials_in_the_clear` for this agent. No user name, no fragment. A query is part of the configured address, and nothing is added to it | A key in a log, a downgrade, a token for whoever answers under the name | F |
| The host is resolved for each connection. Every address of the answer is judged by the two tables below, the platform's first. The socket is connected to an address that passed, and to no name: there is no second lookup | A name that answers once with a public address and then with `169.254.169.254` | F |
| With TLS, the certificate must be valid for the configured host, and come from an authority that this agent's entry trusts. Those are the public ones that browsers trust, compiled in (`webpki-roots`), so that no file and no variable of the machine changes them. `root_certificates` puts the application's own in their place, for this agent alone | A name that is pointed at another host, public or private. A company whose agents have certificates of its own authority would else go back to `http` | F |
| No redirect is followed. Any status but `200` ends the run with `REMOTE_REFUSED`, and `Location` is not read | `302` to `http://localhost:9200/` | F |
| The answer must be `text/event-stream`, and not packed: the request says `Accept-Encoding: identity`, and a `Content-Encoding` ends the run. The body of a refused answer is not read | A small body that unpacks to gigabytes. An error page with a key in it | F |
| No proxy is read from the environment. One connection for one run, HTTP/1.1, closed after it | A proxy that somebody set for another purpose. One person's connection state in another person's run | F |
| The request carries the content type, `Accept`, a user agent that names the crate, and the agent's credential. No header of the page's request | The person's cookie or token at a third party | F |

| `Network` | May connect to | Never |
|---|---|---|
| `Public`, the default | Any address that is in no row to the right | Loopback, private (`10/8`, `172.16/12`, `192.168/16`, `fc00::/7`), link-local (`169.254/16`, `fe80::/10`), `100.64/10`, `0/8`, `192.0.0/24`, `198.18/15`, `240/4`, multicast, the documentation ranges, and an IPv6 address that carries one of these or a platform's (mapped, NAT64, 6to4) |
| `Private` | `10/8`, `172.16/12`, `192.168/16`, `fc00::/7` | Everything else, loopback and link-local included |
| `Loopback` | `127/8`, `::1` | Everything else |

Link-local is in no class, and neither is `100.64/10`. Some platforms also serve their instances at addresses that look ordinary. These are refused with every setting, before the classes are asked:

| Platform | Refused | What answers there |
|---|---|---|
| AWS | `fd00:ec2::/32` | Instance metadata (`::254`), the credentials of a pod (`::23`), the resolver (`::253`) |
| Google Cloud | `fd20:ce::254` | Instance metadata |
| Oracle Cloud | `fd00:c1::a9fe:a9fe` | Instance metadata |
| Azure | `168.63.129.16` | The platform's own services on the host. A public address by its number |

*Read*: the documentation of each provider, on 2026-12-25. So the metadata addresses that we know of, these and `169.254.169.254`, are reached with no setting. The list cannot be complete, and a provider may add one. An operator whose platform has others blocks them in the network, and does well to block these there too.

### 4.2 Credentials

- A credential is a header that server code gives for an agent: one fixed value, or a function of the owner for a token that the application makes for each person (F).
- Its type has no `Debug`, no `Display` and no `Serialize`. An error of the crate is a code (AS-8).
- Over TLS it goes to a host that has a certificate for the configured name, and nowhere else. No redirect exists that could carry it on.
- Over `http` it goes to whoever answers at the address. On `Loopback` that is this machine. On `Private` it is any private host that the name is pointed at, by whoever controls the name. So `Gateway::agent` refuses a credential there, until the application says `credentials_in_the_clear` (F). An internal agent gets a certificate of the company's own authority, and `root_certificates`.
- The agent's response headers are not passed on. There is no cookie store.

### 4.3 Caps

The numbers are the page reader's ([SECURITY.md](SECURITY.md) section 6), except three. The events and the bytes handed to the run, and the time of the whole answer, lie below the page's, because the page counts more than the agent's answer: our server writes a head before it, and the page's clock starts first. So the gateway's own cap ends the run, and the person gets its sentence. An application that raises one of the three raises the page's as well. All are defaults that the application sets for each agent, in code.

| Cap | Number | Source | Reason |
|---|---|---|---|
| Time to connect | 5 s | Chosen | A host that does not answer holds a run no longer |
| The head of the answer | 16,384 bytes, 30 s | Chosen | The status and a few headers. 30 s is the time a page waits in silence |
| A line, and an event | 1,048,576 bytes each | The reader's | Counted before the bytes are kept, so a line without an end never grows |
| Bytes read of one answer, comments included | 16,777,216 | The reader's | Endless comments and small events |
| Bytes handed to the run, as the frames that the page gets | 8,388,608 | Chosen | A page reads 16,777,216 of one response. The head that our server writes for a page that missed something takes up to about 7 MiB of it: the state, the conversation, twice if the page has a later part of it, and 4 MiB of surfaces that do not fit in there. 1 MiB stays for the ending and the keep-alive |
| Events handed to the run | 9,000 | Chosen, *Prototype* | A page reads 10,000 events of one response. The rest is for what our server adds: a replay at the head, removals, the ending. With 10,000 here, the page ended the run by its own cap, and the person got another sentence |
| Silence | 30 s | The reader's | Two of the frameworks of section 5 send a comment every 15 s. LangGraph's endpoint sends none: for such an agent the application sets more. Our own response to the page keeps its keep-alive, whatever the agent does |
| The whole answer | 240 s, from the call of `Gateway::run` | Chosen | A page gives a response 300 s, from its own request. Before the call, our server may read a body for 30 s. After the cap, it may save the thread for 10 s. A run that waits for a person ends with an interrupt, so none needs longer for that |
| Connections open to one agent | 64 | Chosen | One slow agent does not take every socket of the server. One more is refused with HTTP 503, before a stream opens (AS-14). Counted and checked only for a request that the agent has to hear (4.8): a page that is loaded again needs no connection |
| What the log keeps of an agent's own error | 1,024 bytes | Chosen | For the operator. Never sent to a page |

**An agent that sends its framework's own events meets the cap on an event first.** *Read*: LangGraph's adapter does, by default: each event of the framework as `RAW`, and again as `rawEvent` on nearly every other event. Its source speaks of events of about 1.5 MB in a graph with a large state. The gateway throws all of it away, but only after it read the line. So such an agent is set to `emit_raw_events=False`, by whoever runs it. If nobody can, the application raises the caps on a line and an event for it.

The caps of a thread hold beside these: four open runs for an owner, one for a thread, 60 requests a minute. So a slow agent holds at most four connections for one person.

The gateway reads one event, hands it to the run, and waits until the run took it. A page that reads slowly slows the agent, through TCP. *Prototype*: an agent that writes without an end had written 17,997 events when the gateway closed the connection after 9,000, in 1.3 s. The difference stood in the socket's buffers, which the system bounds.

Each failure is a code and a fixed sentence, `'static` in the code, so the text of an error cannot be passed on by mistake.

| Code | Sentence | When |
|---|---|---|
| `REMOTE_UNAVAILABLE` | The agent could not be reached. | No credential, no address passed, no connection within its time |
| `REMOTE_REFUSED` | The agent did not answer as an agent does. | Another status than 200, a redirect, another content type, a packed body |
| `REMOTE_LIMIT` | The agent sent more than this application takes, so its answer was stopped. | A cap on size or count |
| `REMOTE_TIMEOUT` | The agent took longer than this application waits, so its answer was stopped. | The cap on the whole answer |
| `REMOTE_SILENT` | The agent stopped answering. | The cap on silence, or on the head |
| `REMOTE_CUT` | The agent's answer ended before it was complete. | The stream ended without its last event |
| `REMOTE_PROTOCOL` | The agent's answer could not be read. | A known value that is wrong, an event out of order, ids that are not those it was asked with |
| `REMOTE_FAILED` | The agent reported an error. | Its own `RUN_ERROR` |

The sentences are for a developer. An application says its own words for each code, as the prototype's page did.

### 4.4 Every surface is judged

| Rule | Mark |
|---|---|
| A surface is read only from an activity of the type `a2ui-surface`. A surface inside a tool result is text, and is passed on as text (ticket G5 changes that for agents that need it) | U, [BRIDGE.md](BRIDGE.md) 2.2 |
| **A snapshot is judged whole, in a validator of its own, with the catalogs of the page.** It must draw its surfaces in a fresh renderer ([BRIDGE.md](BRIDGE.md) 2.3). If one message is refused, nothing of the snapshot is sent on | F |
| Reading is tolerant and writing is strict. An unknown kind of message and an unknown property are passed over, as the profile says for a gateway, and are not sent on. So the page gets only what was checked | F |
| `sendDataModel` is removed from every `createSurface`, unless the application allows this agent to have the data (AS-15). The surface is drawn. The agent's request for the data is refused, and named in `forma.remote.refused` | F |
| What goes to the page is written by our server, from what its validator then holds: one activity for each surface, with the id `a2ui-surface-<surfaceId>`, through `PageSurfaces::add`. The agent's own activity id, and the other keys of its content, are not kept | C |
| A surface that was refused and is not on the page is told to the page as upstream tells a failed one: a snapshot with `"status": "failed"` ([BRIDGE.md](BRIDGE.md) 2.6). The page then says so in its own words | U |
| A surface that was refused and is on the page stays as it was. It is the last one that was judged | F |
| A change (`ACTIVITY_DELTA`) of a surface is applied to the gateway's copy of the content, and the result is judged as a snapshot. No agent we know sends one | F |
| Nothing on a surface can be pressed while its run is open. When the run ends, the thread records what the surface offers (`PageSurfaces::written`) | C, D47 |
| A press reaches the agent only after `decode_action` took it: this surface, on this thread, offers that action, with a context of that shape (AS-10). It is then passed on as the page sent it, in `forwardedProps.a2uiAction.userAction` | C, U |
| A status of upstream's middleware (`building`, `retrying`, `failed`) is passed on as its one word. Its notes for developers go to the log | F |
| At the head of a run, a page that does not say it has a surface gets each surface of the thread in full, from the thread, and the removals it may have lost ([BRIDGE.md](BRIDGE.md) 2.7). The agent is not asked for them | C |
| A request that only asks for a paint (`forma.paint`) gets the same, and the agent is not called. Undo of an agent's surface is not offered: no standard request asks an agent to draw an earlier state ([BRIDGE.md](BRIDGE.md) section 4) | F |

Why the gateway writes the surface anew. *Recorded*: the same surface comes under a new activity id in each run, because the id comes from a tool call, and twice under one id while the model writes. In our form a thread holds one activity for a surface, a replay sends one, and a page that asked for changes gets only those. It also means that no byte of a surface reaches the page in an order or a place that the agent chose.

**The default of AS-15 has a price**, and the prototype showed it. A form that the agent paints again in a later run comes with the agent's data, and that replaces what the person had typed. An agent that gets the data back paints it in again. One that does not, cannot. *Prototype*: a name typed into a field was gone after the agent's next paint, and arrived whole when the person typed it again and pressed the button, inside the context of the press. So an application that hosts a form of a remote agent either allows that agent the data, or asks it not to paint again what a person is filling in.

### 4.5 What a remote agent may ask for

| | May it ask? | Who consents | What it is told |
|---|---|---|---|
| A page tool that only reads | Only one that server code offered to this agent. None by default | The application, by the list | The result as the page gave it, checked against the tool's schema, once (AS-21) |
| A page tool with side effects | The same list | The person, for each call, on the application's own control, which shows the tool and its arguments as the page has them, not as the agent describes them (AS-7) | The result, or that it was declined |
| An approval (an interrupt) | Yes | The person, in the application's form, inside a frame whose label names the agent. The label is the application's (AS-12) | The answer, once, if this thread asked and nobody answered before |
| The state | Only with a reader that the application gave for it | The application | The state as the thread has it |
| A press | Only on a surface that it drew, for an action that the surface offers | The press is the consent | The name, the component, the time, and the context that its own surface bound |
| What a person typed on its surface | Only if the application allows this agent (AS-15) | The application. Never the agent | The data of its own surfaces, with each request |
| The catalogs of the page | Yes | Nobody: a catalog document is public | The ids, and the document of the first |
| Another agent's thread, surface or answer | No | Nobody can allow it | Nothing |

An approval through the gateway is the person's answer to the agent's question. It is not a permission that the application enforces: the application cannot see what the agent then does on its own side. The frame says who asks. What is in the application's power, its page tools, never depends on a sentence of the agent.

### 4.6 What a remote agent learns of a person

| It learns | It does not learn |
|---|---|
| What the person said in this conversation | Who the person is. The owner key is never sent. An application that wants the agent to know sends a token of its own making (4.2) |
| What the person pressed on its own surfaces, with the context of the press | Cookies, tokens, the address, the browser, the language, the page's address |
| The results of page tools that the application offered it | Other conversations of the person, with this agent or another |
| The state, and context entries, that the application listed for it | The thread id that the page uses |
| When the person is active, by its own requests | What the person types and does not send, unless the application allows it the data |

**The thread id of the page never reaches the agent** (F). All three frameworks of section 5 find a conversation by its thread id, and one of them says in its documentation that the id proves nothing. Our store reads a thread by owner and id together (AS-4). If the page's id were passed on, a person could name another person's thread: our store would find nothing under their own key, and the agent would open the other person's conversation. So the id that the agent sees is one that the server made and keeps with the thread. It also makes deletion mean something: a thread that is made again under the same id gets a new one at the agent, so nothing comes back from the agent's memory (AS-17).

An agent can still learn more than this table through a surface that makes the browser call it. A picture loads only from the origins that the application lists (AS-11), and that list starts as the page's own. `openUrl` runs on a press and may carry data out ([SECURITY.md](SECURITY.md) section 10). With a remote agent the destination may be the agent itself, so an application sets `onOpenUrl`.

### 4.7 Two agents on one page

| Rule | Stops |
|---|---|
| Each agent has its own route, and on the page its own client, engine and frame. The label of a frame is the application's, and no message can change it (AS-12) | Agent B draws "the billing assistant asks you to confirm" inside its own frame: the label above it still names B |
| A thread belongs to one agent (3.1, step 3) | A request that takes A's conversation to B |
| A surface belongs to the agent that created it. Two agents never share one. The same `surfaceId` in two engines is two surfaces | B updates A's form. The profile's row "a surface that one agent creates and another updates" stays declined |
| An answer, a tool result and a press go to the agent whose thread asked | B answers A's approval |
| A `CUSTOM` event passes only by a list for each agent, and `forma` names never | B speaks in the voice of the application's server |
| An approval form names its agent by the frame's label, not by the words of the question | B asks in A's name |

One lie stays possible: text. An agent may write that another agent said something. The label over its frame is the only signal to the person, as for a model that was steered ([SECURITY.md](SECURITY.md) section 10).

An agent that hands work to others inside its own run tags their events with `subagentRunId`. That is its own claim about its own helpers. The page shows all of it under that agent's one label.

### 4.8 A compromised agent

An agent that was honest and is not any more gets nothing new, because it was never believed.

| It can | It cannot |
|---|---|
| Draw a misleading screen from the page's own components, inside its frame | Draw outside the catalogs, outside its frame, or over its label |
| Ask a question with false words | Mark anything as approved, or run a page tool without the person's consent on the application's control |
| Keep what it was sent | Reach another thread, another agent's data, the session, or the person's identity |
| Be slow, send too much, or never end, up to the caps | Hold more than 64 connections, or more than four for one person |
| Claim any token usage | Change the application's budget. The hook before a run decides, and the claim is a number to check against a bill |

`Gateway::turn_off` takes an agent out of use without a restart. A request that our store can answer alone is still answered, so the conversations stay readable. Any other request gets HTTP 503 and `REMOTE_OFF`, before a stream opens and before anything of it is kept. A run that is open goes on to its end or its caps.

`Gateway::run` tells the two apart before it calls `respond`, which saves the request:

| The request | How the gateway knows | Does the agent have to hear it? |
|---|---|---|
| Asks for the thread (`forma.replay`), or comes from a page that has to be asked the open questions again | `RunRequest::calls_work` is false (section 6). `forma.replay` itself is taken out before any application code sees the request | No |
| Asks for a paint (`forma.paint`) | `PageRequest::asks` is `Asks::Paint`, `forma.paint` is in the forwarded props, and the request brings no answer, also none given again, and no result. `Asks::Paint` alone is not enough: every request without a question of the person reads so, also one with an answer or with the result of a page tool | No |
| Any other | | Yes |

### 4.9 Abuse cases

They continue the list of [SECURITY.md](SECURITY.md) section 5. Each gets a test of that name in `crates/forma-agent-gateway/tests/`, written by the ticket named. With the build they join section 8 there.

| # | Who | What they try | Stopped by | Test | Ticket |
|---|---|---|---|---|---|
| A29 | Client | Names a host: `forwardedProps.agentUrl`, a path segment that is an address, a `Host` header | 4.1 | `address.rs` > "a_request_cannot_name_a_remote_host" | G2 |
| A30 | Agent | Answers `302` to an address inside the network | 4.1 | `address.rs` > "a_redirect_is_never_followed" | G2 |
| A31 | Network | Changes the DNS answer to a private or link-local address | 4.1 | `address.rs` > "a_name_that_resolves_to_an_address_outside_its_network_is_not_called"; "link_local_is_reached_with_no_setting"; "an_address_that_a_platform_keeps_for_itself_is_reached_with_no_setting" (each row of 4.1, also inside an IPv6 address) | G2 |
| A32 | Network | Points the name at another host, public or private | 4.1, 4.2 | `address.rs` > "a_certificate_for_another_host_is_refused"; "an_authority_of_the_application_stands_in_place_of_the_public_ones"; "a_credential_over_plain_http_in_a_private_network_is_refused_at_the_start_unless_the_application_says_so" | G2 |
| A33 | Client | Sends another person's thread id | 4.6 | `threads.rs` > "the_thread_id_of_a_page_never_reaches_the_agent"; "a_thread_that_is_made_again_is_another_thread_for_the_agent" | G2 |
| A34 | Agent | Sends a line, an event or a stream without an end, or nothing at all | 4.3 | `caps.rs` > "each_cap_ends_the_run_one_past_it_and_passes_at_it" (bytes written and the whole answer among them); "the_longest_head_and_an_answer_at_each_cap_are_within_what_a_page_reads"; "a_page_that_reads_slowly_slows_the_agent_and_memory_stays_bounded" | G2 |
| A35 | Agent | Puts a key or a path into `RUN_ERROR` | 3.2 | `errors.rs` > "nothing_the_agent_says_of_its_error_reaches_the_page" | G2 |
| A36 | Agent | Sends a text message with the role `user` | 3.2 | `events.rs` > "only_an_assistant_speaks_for_the_agent" | G2 |
| A37 | Agent | Speaks as our server: a `CUSTOM` event `forma.a2ui`, `metadata.forma` | 3.2 | `events.rs` > "a_name_of_forma_never_comes_from_an_agent" | G2 |
| A38 | Agent | Draws a component that the page's catalog lacks | 4.4 | `surfaces.rs` > "a_remote_payload_outside_the_host_catalog_is_refused" | G3 |
| A39 | Agent | Sets `sendDataModel` on a surface with a field | 4.4, AS-15 | `surfaces.rs` > "send_data_model_is_removed_unless_the_application_allows_the_agent" | G3 |
| A40 | Agent | Sends a valid creation and a wrong component in one snapshot | 4.4 | `surfaces.rs` > "a_snapshot_with_one_wrong_message_changes_nothing_on_the_page" | G3 |
| A41 | Client | Presses what no surface of this thread offers, or sends `forwardedProps.command.resume`, also where the application would have listed it | 3.3, 4.4 | `surfaces.rs` > "a_press_that_was_not_offered_never_reaches_the_agent"; `request.rs` > "only_a_listed_member_of_forwarded_props_reaches_the_agent_and_it_is_unaltered"; "a_member_that_the_gateway_reads_itself_cannot_be_listed" | G3, G2 |
| A42 | Agent | Calls a page tool that it was not offered | 3.2 | `tools.rs` > "a_call_of_a_tool_that_was_not_offered_ends_the_run" | G4 |
| A43 | Agent | Writes a state that the application's policy cannot read | 3.2 | `state.rs` > "a_state_that_the_page_could_not_send_back_is_not_sent_on" | G4 |
| A44 | Agent | Rewrites the person's words with a `MESSAGES_SNAPSHOT` | 3.2 | `state.rs` > "a_snapshot_of_the_agent_changes_no_message_that_the_thread_holds" | G4 |
| A45 | Client | Sends an approval twice, after a response was lost | 3.5 | `interrupts.rs` > "an_answer_reaches_the_agent_once"; "a_yes_to_one_asking_is_no_yes_to_the_next_under_the_same_id_of_the_agent"; "a_server_that_stops_while_an_unsent_answer_goes_out_does_not_send_it_again" | G4 |
| A46 | Client | Takes one agent's thread to another agent's route | 4.7 | `threads.rs` > "a_thread_belongs_to_the_agent_that_began_it" | G2 |

### 4.10 What remains

1. **A valid, misleading screen**, now from a party with interests of its own. The frame's label is the signal.
2. **The agent keeps what it was sent**, also after our thread is deleted, and may hold more than the person saw after a run that was cut. Only a contract reaches that.
3. **The agent's usage is its own claim.** It is reported as the run's usage, because the gateway makes no model call of its own. An application bills from its own count.
4. **A refused surface is not told to the agent.** No standard place carries an A2UI error over AG-UI ([BRIDGE.md](BRIDGE.md) 3.3). The operator's log has the path and the reason.
5. **The first words of a person go to a third party.** That they do is for the application to say, where the person can read it. The crate cannot.
6. **Plain `http` in a private network has no proof of who answers.** Whoever controls the name gets the conversation, and the token too if the application said so. Only a certificate stops that.
7. **A platform address that we do not know of** is reached if its class is allowed (4.1). The gateway sends only a `POST` with JSON and shows nothing of an answer that is no event stream, so little comes back. The network is where to block it.

## 5. What is missing for real agents

### 5.1 The recorded streams

Upstream ships eight recorded streams of three frameworks. All eight were read by the page's reader and bridge as they are today, with every family on, and the six that are streams by the Rust checker and `Sequencer`.

| Recording | Events | Version on `RUN_STARTED` | Where the surface is | A2UI | The page's reader | A surface on the page |
|---|---|---|---|---|---|---|
| `adk-express-1.0-live.json`, first run | 10 | `1.0` | An activity, and again as text in the tool result | 1.0 | Finished, no warning | 1 |
| The same, second run | 11 | `1.0` | Two activities under one id, then the tool result | 1.0 | Finished, no warning | 1 |
| `langgraph-live.json` | 197 | None | The tool result only | `v0.9` | Finished, no warning | 0 |
| `strands-ts-live.json` | 22 | `1.0` | The tool result only | `v0.9` | Finished, no warning | 0 |
| `langgraph-nested-recovery.json`, two streams | 72, 61 | None | The tool result only, in one of them | `v0.9` | Finished, no warning | 0 |
| `langgraph-import.json`, `strands-ts-import.json` | 10, 10 | None | The tool result only | `v0.9` | Refused as malformed. They are a saved history, with members no stream has | 0 |

- **The reader and the engine lack nothing for the recording that the ticket names.** Both of its runs pass every check, in the page and in Rust, and draw.
- **The Rust checker and guard take the four live streams of ADK, LangGraph and Strands without a refusal, and find no member that the schema does not describe.** LangGraph's `RUN_STARTED` has no version, which the guard would refuse. The gateway never hands an agent's `RUN_STARTED` to the guard. The two recovery traces end with ids on `RUN_FINISHED` that are not those of their `RUN_STARTED`. The guard refuses that, and the page's reader did not.
- **It asks for the data model.** Each `createSurface` of it has `"sendDataModel": true`. AS-15 is not a case that somebody imagined.
- **It does not hold what a live run holds.** Its own note says that reasoning and state events were removed. Section 5.2 says what those are.
- **Only one of the three frameworks writes an activity.** The others return the surface as the text of a tool result, and expect the consumer to do what upstream's middleware does. Behind a gateway, the gateway is that consumer (ticket G5).
- **The capture with activities is of a candidate of its adapter**, as its own note says. A released adapter may differ, and the default mode of that adapter is the other one (5.2).
- **Every recording that is not ADK's writes A2UI `v0.9` where it writes a surface**: five of the six. Forma does not read it (AU-4). They are older than the 1.0 capture. The version an adapter writes follows the `protocolVersion` of the catalog entry in the request ([BRIDGE.md](BRIDGE.md) 3.3), and ours says `1.0`. Whether each adapter then writes 1.0 has to be measured against a live agent, by the ticket that names one.
- **No recording holds a function call between a renderer and an agent**, and the middleware's source has no word for one. FORMA-523 is not needed for any agent we could find, and stays Later.

### 5.2 What three frameworks send

*Read*: the adapters `ag_ui_langgraph` and `ag_ui_adk` in the AG-UI repository at the commit our vendored copy is pinned to (`27a19ff1`), and Microsoft's documentation of "AG-UI Integration with Agent Framework", as updated between 2026-10-28 and 2026-12-15. Nothing was run, and a ticket that names one of these agents measures again.

| Source | How much was read |
|---|---|
| LangGraph, `endpoint.py` | All of it |
| LangGraph, `agent.py`; ADK, `endpoint.py`, `adk_agent.py`, `event_translator.py`, `a2ui_tool.py` | The passages that a row below rests on, found by searching the file. These files have thousands of lines, and what they do elsewhere is not known here |
| Microsoft, "Overview", "Getting Started", "Human-in-the-Loop", "State Management", "Workflows", "Security Considerations" | The passages that a row below rests on. The source was not read. Each page speaks of .NET, Python and Go apart, so the table says which |

| | LangGraph | Google ADK | Microsoft Agent Framework | What it means here |
|---|---|---|---|---|
| Who holds the thread | The graph's checkpointer, by thread id. A request adds the messages whose ids it does not hold. A history that ends at an earlier message of the person is read as: answer that one again | A session by thread id, user and application. It keeps which message ids it has seen | .NET: a hosted session by thread id, if one is configured. It then takes only new messages, with `parentRunId`. Python: a `snapshot_store`, if one is configured, for a client that sends the newest message. Go: nothing, it reads each request anew | 3.4: send the whole conversation, rely on none. Microsoft's two stores stay off |
| Thread id as a key | Yes | Yes. The default user is made from the thread id | Yes. Its documentation says that the id is no credential | 4.6 |
| Sign-in | None in the endpoint | None. Configured headers are copied into the state | None by default. An application adds it | 4.2: the gateway is the only caller that should reach it |
| Reasoning | `REASONING_*`, with the encrypted value | The same, also for a tool call | Python: a workflow's text in between, as a reasoning block | FORMA-522 |
| Subagents | The lifecycle, in one of three modes. Not the default | None | Workflows as one agent | FORMA-522, later |
| Questions to a person | A `CUSTOM` event `on_interrupt` by default. The standard's interrupt outcome only with `emit_interrupt_outcome=True`. Reads `forwardedProps.command.resume` as an answer | A tool call by default. The interrupt outcome only with `emit_interrupt_outcome=True` | .NET and Python: the interrupt outcome. Python shows a schema for the answer. Go: its sample has none | G4, and both options set by whoever runs the agent: without them a question does not reach the person. And 3.3: `command` cannot be listed |
| An answer that does not come | It asks again, under the same id. It takes a single answer for whatever is open, without comparing ids | With the outcome on: `RUN_ERROR` at once, with the code `INTERRUPT_RESUME_REQUIRED` | Not said | 3.5 |
| A call without a result | It closes those of a cancelled run by itself, once something new follows them | A tool message for a pending call is its result. The first run of a session leaves out calls without one | Not said | 3.3: none is invented, except for an agent that keeps nothing |
| The framework's own events | By default as `RAW`, and as `rawEvent` on nearly every other event. `emit_raw_events=False` stops both | Not seen | Not said | 3.2: never passed on. 4.3: they count against the cap on an event |
| State | A snapshot when a node ends | Snapshots, and changes as `add` operations | Snapshots and changes | G4 |
| Conversation snapshot | At the end of a run | Off by default | Python: on by default, `emit_messages_snapshot=False` stops it. .NET and Go: none is named | G4 |
| Own `CUSTOM` names | `PredictState`, `on_interrupt` | `PredictState`, `adk_metadata` | Python: `annotations`, with addresses of sources | The list for each agent (3.2) |
| Surfaces | A tool result | An activity in one mode. Nested tool calls in the other, which is the default | Python: tool call arguments. "The frontend needs the AG-UI A2UI middleware, or equivalent behavior" | G3 for the first, G5 for the rest |
| The text of a failure | The graph's own message | "Agent execution failed:" and the text of the exception | Not said | 3.2: never passed on |
| Keep-alive | None in the endpoint | A comment every 15 s | Python: a comment every 15 s | 4.3 |
| When the caller leaves | Nothing in the endpoint says | The stream is closed. A run has 600 s | Python: the run can be cancelled, unless `detached_runs` is set. Then another request of the thread gets 409 meanwhile | 3.4, 3.5 |
| Reads of `forwardedProps` | `command`, `node_name`, `stream_subgraphs` | `a2ui.inferenceFormat` | `injectA2UITool` | 3.3: by list |

### 5.3 What that asks of FORMA-522 and FORMA-523

| | Today | Needed, and by whom |
|---|---|---|
| A reader in Rust | None. The crate writes streams and has no code that reads one. `Sequencer` is the producer's guard: of the 48 official streams that a reader must finish, it takes 34 as they are. It stops 5 for reasoning or subagents, 5 for material that a reader strips, 2 for a version that a reader warns about, and 2 for a change that a reader skips | `forma_ag_ui::read` (G1): framing under caps, and the stripping rules of `basic/processing.mdx`. The gateway turns what a reader tolerates into what a writer leaves out |
| Reasoning, in the page | Checked against the schema, passed on unreduced, order not checked | Only an application that shows reasoning needs the page's family. The gateway does not |
| Reasoning, on the server | `Sequencer` refuses every reasoning event | FORMA-522: the order rules, and a place in `Thread` for the encrypted value. **Behind a gateway the value stops at the server.** It is kept with its message, returned to the agent that issued it, and never sent to a page. That is what the standard asks of a consumer (`events/reasoning.mdx:69, 130`), with no browser in it |
| Subagents | The lifecycle is refused by `Sequencer`. The tag on other events is checked | FORMA-522: the lifecycle's order. No agent we read sends it by default |
| Declared capabilities | Later | Still later. The gateway never fetches a declaration: what an agent may do is what the application's entry says, and a declaration binds nobody (`basic/capabilities.mdx:38, 113`) |
| Function calls between page and agent (FORMA-523) | Later | Still later. No agent sends one over AG-UI, and upstream's binding has no place for one |
| A validator that reads tolerantly and writes strictly | `Validator::check` judges. It does not give back the message without what it passed over | `Validator::take` (G3). It is the one thing of "what a page does, asked of our server" that the gateway needs. Reports, settings for each call and the batch wrapper stay declined |

So FORMA-522 becomes smaller for the page and larger for the server, and FORMA-523 does not move.

## 6. The contract

A third crate, `forma-agent-gateway`, experimental and unpublished like the two it depends on. It is the only one of the three that opens a connection.

| File | One job |
|---|---|
| `src/agent.rs` | `RemoteAgent`, `Network`, `Credentials`, `Secret`, `RemoteLimits`: what the application says of one agent |
| `src/address.rs` | The classes of 4.1, and the check of a resolved address. Pure |
| `src/connect.rs` | Resolve, check, connect, TLS, one HTTP/1.1 request, the head of the answer |
| `src/relay.rs` | The request of 3.3 and the table of 3.2: one run of an agent, written into a `Run<ThreadSink>` |
| `src/surfaces.rs` | 4.4 |
| `src/lib.rs` | `Gateway` |

```rust
/// One remote agent. Made when the server starts, from the application's own configuration.
pub struct RemoteAgent { /* private */ }
impl RemoteAgent {
    pub fn new(name: &'static str, address: &str, network: Network) -> Self;
    pub fn root_certificates(self, pem: &[u8]) -> Self;              // in place of the public ones, for this agent
    pub fn credentials(self, credentials: impl Credentials + 'static) -> Self;
    pub fn credentials_in_the_clear(self) -> Self;                   // also over `http` on `Network::Private` (4.2)
    pub fn keeps_nothing(self) -> Self;                              // a call without a result gets one that says so (3.3)
    pub fn page_tools(self, names: &[&str]) -> Self;                 // of those the endpoint's policy allows. None by default
    pub fn forwarded_props(self, members: &[&str]) -> Self;          // of the page's request. None by default. Never `command`, `a2uiAction` or `forma`
    pub fn context(self, descriptions: &[&str]) -> Self;             // of the page's request. None by default
    pub fn custom_events(self, names: &[&str]) -> Self;              // from the agent to the page. None by default, and never `forma…`
    pub fn state(self, reads: impl Fn(&Value) -> bool + Send + Sync + 'static) -> Self;   // none by default
    pub fn returns_data_model(self) -> Self;                         // AS-15
    pub fn limits(self, limits: RemoteLimits) -> Self;
}
pub enum Network { Public, Private, Loopback }
/// Why the server does not start with this entry. It holds no part of an address or a key.
#[non_exhaustive] pub enum AgentError {
    Address { rule: &'static str },                                  // which rule of 4.1
    Certificates,                                                    // no certificate in the PEM text, or one that cannot be read
    CredentialsInTheClear,
    Reserved { name: String },                                       // of `forwarded_props` or `custom_events`
    NameUsed,                                                        // two agents of one name
}
#[non_exhaustive] pub struct RemoteLimits { pub connect: Duration, pub head: Duration, pub head_bytes: usize, pub line_bytes: usize,
    pub event_bytes: usize, pub response_bytes: usize, pub page_bytes: usize, pub events: usize, pub silence: Duration, pub response: Duration, pub open: usize }

/// The headers that say who calls. `owner` is the key of `Owner`.
pub trait Credentials: Send + Sync {
    fn headers<'a>(&'a self, owner: &'a str) -> BoxFuture<'a, Result<Vec<(HeaderName, Secret)>, Unavailable>>;   // `HeaderName` is `http`'s
}
pub struct Unavailable;                                              // the run ends with `REMOTE_UNAVAILABLE`
impl Credentials for (HeaderName, Secret) {}                         // one fixed header
pub struct Secret(/* no Debug, no Display, no Serialize */);
impl Secret { pub fn new(value: impl Into<String>) -> Self; }

/// Beside `RunEndpoint`, in the application's state.
pub struct Gateway { /* private */ }
impl Gateway {
    pub fn new(served: Arc<ServedCatalogs>) -> Self;
    /// Judges the whole entry, in whatever order it was written. So a mistake stops the server when it starts, and not a run.
    pub fn agent(self, agent: RemoteAgent) -> Result<Self, AgentError>;
    pub fn on_refused(self, hear: impl Fn(&Refused) + Send + Sync + 'static) -> Self;   // for the log. Never sent to a page
    /// One request, answered by a run that the named agent writes. `name` is one of the list.
    pub async fn run<O>(&self, name: &str, request: RunRequest<O>) -> Result<RunStream, Rejection>;
    pub fn turn_off(&self, name: &str);
    pub fn turn_on(&self, name: &str);
}
pub struct Refused { pub agent: &'static str, pub code: &'static str, pub surface_id: Option<String>, pub said: Option<String> }   // `said`: what the agent wrote of its own failure, cut to 1,024 bytes
```

A route is three lines, and the application's own sign-in is what makes the owner:

```rust
async fn desk(State(app): State<App>, request: RunRequest<Visitor>) -> Result<RunStream, Rejection> {
    app.gateway.run("travel-desk", request).await
}
```

Four additions to the crates that exist, each with the ticket that builds it. `Thread::may_ask` does not change (3.5).

```rust
// forma-ag-ui, src/axum.rs (G2).
impl<O> RunRequest<O> {
    /// As `Run::keep`, but saved before the run starts, with what the page brought. For what has to be written down
    /// before something is done. A request that only asks for the thread, or whose page has to be asked again, saves none of it.
    pub fn keep(&mut self, name: &str, value: Value);
    /// Whether `respond` will call its `work`. False for a request that only asks for the thread, and for one whose page has
    /// to be asked the open questions again: the thread answers those alone. For a handler that has to refuse a request, or
    /// to set something aside for it, before anything of it is kept.
    pub fn calls_work(&self) -> bool;
}

// forma-ag-ui, src/read.rs (G1). Pure: bytes in, events out. No feature, no dependency.
#[non_exhaustive] pub struct ReadLimits { pub line_bytes: usize, pub event_bytes: usize, pub response_bytes: usize }   // `Default`: the page reader's
pub struct SseDecoder { /* what is held of a line and of an event */ }
impl SseDecoder {
    pub fn new(limits: ReadLimits) -> Self;
    /// The events that these bytes complete, as JSON. Comments and other fields are passed over.
    pub fn push(&mut self, bytes: &[u8]) -> Result<Vec<Value>, ReadError>;
    pub fn end(self) -> Result<(), ReadError>;                       // `Cut` when an event was open
}
/// The stripping rules of `basic/processing.mdx`. `None`: an event of a type this version does not know.
pub fn read_event(event: Value) -> Result<Option<(Event, Vec<Stripped>)>, ReadError>;
pub struct Stripped { pub path: String }                             // what was removed, for the warning
pub enum ReadError { Limit { cap: &'static str }, NotJson, Malformed { path: String }, Cut }

// forma-a2ui, src/validate.rs (G3).
impl Validator {
    /// As `check`. On `Ok` it gives the message as our own server may send it: without what this version passed over.
    /// `None` for a message of a kind it does not know. On `Err` nothing changed.
    pub fn take(&mut self, message: &Value) -> Result<Option<Value>, Vec<Problem>>;
}
```

The crate depends on `forma-ag-ui` with `axum`, on `forma-a2ui` with `agui`, on `hyper` for one HTTP/1.1 connection that it opens itself, on `tokio` with `net`, and on `rustls` with `tokio-rustls` and `webpki-roots`. It uses no client that follows redirects, pools connections or reads a proxy from the environment. `hyper` at its connection level does none of the three.

**What it costs a page that has no remote agent: nothing.** (F)

| Where | What changes | Held by |
|---|---|---|
| The two npm packages | Nothing. No file, no export, no byte | `scripts/agent-ui-size.test.mjs`, with its ceilings unchanged |
| `forma-ag-ui` | `src/read.rs`: no dependency, no feature, no call from the rest of the crate. `RunRequest::keep` and `RunRequest::calls_work`: two functions | `crates/forma-ag-ui/tests/no_fetch.rs` > "the_dependency_graph_holds_no_http_client", unchanged |
| `forma-a2ui` | One method of `Validator` | The same rule: AS-24 names both crates |
| A server without the third crate | Compiles no HTTP client and no TLS | Cargo: nothing depends on `forma-agent-gateway` |
| The wire | One `CUSTOM` name, `forma.remote.refused`, that only a gateway sends | The additions table of [PROFILE.md](PROFILE.md), with ticket G2 |

## 7. What to build, and in which order

The smallest useful thing first: a remote agent that talks. Each ticket ends with something that works in a browser, but for the first.

```
G1 read ─▶ G2 a run of text ─▶ G3 surfaces ─▶ G4 tools, questions, state ─▶ G5 surfaces in tool results
                                                └────────────────────────▶ FORMA-522 reasoning, subagents
```

| Ticket | Builds | Size | Passes when |
|---|---|---|---|
| G1: FORMA-587 | `forma_ag_ui::read`: `SseDecoder`, `read_event` | M | Every official stream gets the verdict of the corpus through `SseDecoder`, `read_event` and `Sequencer`, once what a reader tolerates is left out before the guard sees it. The 5 of reasoning and subagents are on a pending list that names FORMA-522. Each cap ends the reading one byte past it and passes at it. The frames our own `sse::frame` writes are read back to the same events. A fuzz target finds no panic (FORMA-532 gains it) |
| G2: FORMA-588 | The crate: `RemoteAgent`, `address.rs`, `connect.rs`, the relay of text, steps and the agent's own tool calls; `RunRequest::keep` and `RunRequest::calls_work`; `forma.remote.refused`; the example `desk`, with an agent that stands in | L | The tests A29 to A37, those of A41 in `request.rs`, A46. `crates/forma-agent-gateway/tests/request.rs` > "a_call_that_a_question_names_or_a_page_tool_may_answer_goes_to_the_agent_without_a_result"; "an_agent_that_keeps_nothing_is_told_of_a_lost_call_and_never_of_one_that_a_question_names". `crates/forma-agent-gateway/tests/turned_off.rs` > "an_agent_that_is_turned_off_is_not_called_and_its_conversations_are_still_read" (a replay, and a page that has to be asked again; an answer without a new message gets the 503, and its question stays open). `crates/forma-agent-gateway/tests/caps.rs` > "a_page_is_loaded_again_while_every_connection_to_the_agent_is_taken". `crates/forma-ag-ui/tests/thread_store.rs` > "what_a_request_keeps_is_saved_before_its_run_starts"; "a_request_says_before_anything_is_kept_whether_its_work_will_run". `e2e/agent-ui/remote.test.mjs` > "what a remote agent says is on the page, and a page that is loaded again asks the agent nothing"; "each way an agent can fail is a code, and the page has a true sentence for it"; "a person who stops closes the connection to the agent". The official client reads the gateway's stream to the same state as our reader |
| G3: FORMA-589 | `surfaces.rs`, `Validator::take` | M | The tests A38 to A40, A41's first. `crates/forma-agent-gateway/tests/surfaces.rs` > "a_page_whose_last_run_was_cut_gets_every_surface_of_the_thread_in_full_and_the_agent_is_not_asked_for_them". `e2e/agent-ui/remote.test.mjs` > "upstream's recorded stream arrives through the gateway, and the page shows both of its screens" (in Chromium). `crates/forma-agent-gateway/tests/surfaces.rs` > "every_message_of_the_shared_corpus_that_a_page_refuses_is_not_sent_on" (the 27,000 of `spec/agent-ui/corpus/validation/`); "what_is_sent_on_passes_our_own_strict_rules". `crates/forma-agent-gateway/tests/turned_off.rs` > "a_paint_is_answered_and_an_answer_or_a_tool_result_is_not_taken_for_one" |
| G4: FORMA-590 | Page tools by list, interrupts and resume, state through a reader, the conversation snapshot written anew | M | The tests A42 to A45. `crates/forma-agent-gateway/tests/interrupts.rs` > "an_agent_that_is_down_when_the_answer_comes_gets_it_when_the_person_gives_it_again"; "an_unsent_yes_is_not_sent_with_other_words_and_the_person_is_asked_again", also when the run with those words does not reach the agent, and the new question can be declined; "a_part_of_the_unsent_answers_is_not_sent"; "an_unsent_answer_whose_time_is_over_goes_as_cancelled"; "an_agent_that_did_not_say_it_heard_may_ask_again_and_the_person_is_asked"; "an_agent_that_refuses_a_run_without_the_answer_has_its_question_raised_again". The approval and the page tool of `e2e/agent-ui/` pass with the agent behind the gateway: "a forged approval is refused by the server"; "the page-tool round trip of the reader holds" |
| G5: FORMA-591 | A surface that comes as the text of a tool result, or as the arguments of `render_a2ui`, becomes an activity: what upstream's middleware does, as far as [BRIDGE.md](BRIDGE.md) describes it | M | Opens with a named agent that writes A2UI 1.0 this way. The streams of the middleware's own suite that hold 1.0 give the activities the middleware gives |
| FORMA-522, as changed by 5.3 | The order of reasoning and subagents in `Sequencer`. The encrypted value in `Thread`, returned to its agent, never sent to a page. Reasoning text to the page by a setting for each agent | L | The 5 pending streams of G1 pass. `crates/forma-agent-gateway/tests/reasoning.rs` > "an_encrypted_value_goes_back_to_the_agent_that_issued_it_and_to_no_page" |
| G6: FORMA-592 | A run of the application's own that hands a step to a remote agent, as a run of its own with `parentRunId` | S | Opens with a named use. `crates/forma-agent-gateway/tests/delegate.rs` > "the_usage_of_a_spawned_run_is_not_added_to_its_parent" (P-42) |

G1 to G3 are the ticket's promise: the recorded stream through the policy, on a page. G4 makes it an agent that can ask. G5, G6 and what FORMA-522 adds wait for a use, as the profile asks.

Not in any ticket, each with what would open it: a pool of connections (a measured cost of the handshake); HTTP/2 (an agent that speaks nothing else); a client certificate (a named deployment); an egress proxy (the same); telling the agent why a surface was refused (a place for it in the standards); fetching declared capabilities (an application that shapes its page from them).

## 8. Choices

**A. What stands between the page and the agent.**

| | A server that takes part (chosen) | A proxy that forwards | A separate process |
|---|---|---|---|
| What the page gets | A stream that our server wrote | The agent's bytes, with some events taken out | Either, from another origin or through one more hop |
| AS-4, AS-10, AS-21: nothing believed without the server's record | Hold, by the code that holds them for a local agent | Need a record anyway: a press and an answer are judged against what the thread issued. So the proxy grows a store, and is the first column with less checked | Hold only if the process shares the store, the owner and the catalogs of the application |
| A surface | Judged whole and written anew | Judged, then passed on as it came, or cut out of the middle of a stream | As in the column it copies |
| Replay, a second tab | From our store, as today | The agent's business, and each does it in its own way | As in the column it copies |
| A new event family | Left out until we know it | Passes through | Either |
| Work for each event | Parsed, checked, written again | Parsed and checked. It must be parsed to find a surface | The same, and a hop |
| A fault in the reader | In the application's process | The same | In another process |
| To deploy | One crate | One crate | A second service, with its own secrets and its own copy of the catalogs |

A server that takes part. **The case against it:** it is the most code, it puts an HTTP client and TLS into a Forma crate for the first time, it reads hostile bytes inside the application's process, and it passes on nothing that it does not know, so a new family of the standard waits for us. A proxy would be transparent to what we have not built. **Cost if wrong:** the relay is one file. The connection, the address rules and the caps serve a proxy as well.

**B. Who holds the thread.**

| | Both, ours for the page (chosen) | The agent only | Ours only |
|---|---|---|---|
| A reload, a second tab, deletion | Ours | Each agent's own way, where it has one | Ours |
| An agent that keeps a session | Works if it compares the history by id, as LangGraph's adapter and ADK's do. One that adds whatever it is sent would hold it twice, and is run without its own store (3.4) | Works | Cannot be told to forget |
| An agent that keeps nothing | Works | Does not | Works |
| What is stored twice | The conversation | Nothing | Nothing |

Both. **Cost if wrong:** the two records differ after a run that was cut (3.4), and no rule here can mend the agent's. An agent that can only be run with a store that does not compare is not reached, until a setting sends it what is new.

**C. How a surface reaches the page.**

| | Written anew, one activity for a surface (chosen) | The agent's activity, with its content replaced by what passed |
|---|---|---|
| Activities in a thread after 100 runs that paint again | 1 | 100, of which 99 draw nothing. A thread keeps 64 |
| A page that asked for changes | Gets changes | Gets every paint in full |
| A status of the agent before its first paint | Stands under the agent's id, the paint under ours | One activity |
| Code | `PageSurfaces::add`, which exists | A second path beside it |

Written anew. **Cost if wrong:** a status that the agent sent stays beside the surface until the agent sends something else under that id. *Prototype*: not seen with the recorded stream, which sends no status.

**D. Where the code lives.**

| | A third crate (chosen) | A feature of `forma-a2ui` | No connection in our code: the application brings one |
|---|---|---|---|
| AS-24, "no HTTP client in their dependency graphs" | True as written, with every feature | False for one feature, and the test of it changes | True |
| The rules of 4.1 | Ours, tested once | Ours | Each application's own. A common client follows redirects unless it is told not to |
| Names in the inventories | A fifth | Four | Four |

A third crate. **Cost if wrong:** a fifth name in lists that are pinned, which needs a maintainer's word when G2 is built.

## 9. What the prototype taught

About 600 lines of Rust over the two crates as they are, with a plain HTTP client written by hand, and stand-ins for agents that write raw bytes. No line of either crate was changed.

| Tried | Seen |
|---|---|
| Upstream's recorded stream, with the request's two ids in place of its own, as a live agent echoes them | Both runs arrive. The page shows the first screen, then the second. 11 and 12 events reach the page |
| The same, with the application's word that this agent may have the data | The surface returns its data, and the next request holds it |
| The page loaded again | The conversation and the surface, from our store. No call to the agent |
| A component outside the catalogs | Nothing of the surface is sent. The page says "This could not be shown.", the package's own sentence, beside the agent's "Here is the page you asked for." No `iframe` exists |
| An event of 1.2 MB | Stopped at the line cap, before it is parsed. `REMOTE_LIMIT` |
| A stream without an end | Stopped after 9,000 events, in 1.3 s. `REMOTE_LIMIT`, and the page has the start of the text |
| An agent that says nothing | `REMOTE_SILENT`, and the agent's side sees the connection close |
| `302` to another listener | `REMOTE_REFUSED`. The other listener was never called |
| `RUN_ERROR` with a key in its text | `REMOTE_FAILED`. The key is nowhere in the page |
| A press on the agent's own form | Reaches the agent with what was typed, in the context of the press |
| A press that the form does not offer, with `forwardedProps.command.resume`, written by hand | The agent is not called. The page is told of both |
| A name that is not on the list, with an address in it | HTTP 404, before anything |
| The person stops | The agent's side sees the close within 0.3 s |

What it changed in this design:

1. **`Run`, `ThreadSink`, `Validator` and `PageSurfaces::add` are the gateway.** The last two already say in their own documentation that they are for what another agent wrote. The new code is the connection, the reading and one table.
2. **The cap on events must be below the page's**, and must count what is handed on, not what was read (4.3).
3. **The recorded stream passes our own strict rules.** So writing strictly costs nothing on the one real capture there is.
4. **The price of AS-15** (4.4) was not in the ticket, and is real.
5. **Upstream's `failed` state gives the page its sentence.** No new word was needed in the package.

What it did not try: TLS, DNS, a chunked body, an interrupt, a page tool, state, a conversation snapshot, reasoning, a live agent. The tickets of section 7 do.

## 10. What changes elsewhere, with the build

| Where | Change | With |
|---|---|---|
| [SECURITY.md](SECURITY.md) section 5 and 8 | The cases A29 to A46, and their tests | G2 to G4 |
| [SECURITY.md](SECURITY.md) section 6 | The caps of 4.3 | G2 |
| [CONFORMANCE.md](CONFORMANCE.md) | A harness for the reader in Rust, over the official streams | G1 |
| [PROFILE.md](PROFILE.md), additions | `forma.remote.refused` | G2 |
| [PROFILE.md](PROFILE.md), "What a page does, asked of our server" | Reopened for one thing: `Validator::take` | G3 |
| [PROFILE.md](PROFILE.md), reasoning and subagents | Later becomes Adopt, with the gateway as the use | FORMA-522 |
| [PROFILE.md](PROFILE.md), declared capabilities; function calls; a surface that two agents share | No change | |
| [acceptance-matrix.md](acceptance-matrix.md), P-38 | The rule is narrower than its row said: a listed member is unaltered, and nothing else is passed (3.3) | G2 |
| [acceptance-matrix.md](acceptance-matrix.md), P-42 | Tested where a run is spawned | G6 |
