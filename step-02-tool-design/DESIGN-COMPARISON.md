# Bad tool design vs good tool design

The model only sees a tool's **name, description, input schema and annotations**. That is all it has to decide which tool to call and what to send, so they work like a prompt.

`src/bad-design.ts` has one deliberately bad tool, `notes` (never registered on the server). `src/index.ts` has the four good tools that replace it.

| | Bad: `notes` | Good: `list_notes`, `get_note`, `create_note`, `delete_note` |
| --- | --- | --- |
| **Name** | One vague word. "Notes" could mean read, write or delete | A verb and a noun. The name alone says what happens |
| **Description** | None. The model has to guess | Says what the tool does, **when** to use it, and what to call first ("call list_notes if you don't have the id") |
| **Input** | `action` is any string, `data` is anything | Required fields, length limits, an id format, and a description with an example for each field |
| **One job per tool** | One tool does four jobs, chosen by a string | Four tools, one job each, so the model picks by meaning |
| **Annotations** | None, so the client can't tell a read from a delete | Reads are `readOnlyHint`; `delete_note` is `destructiveHint`, so Claude and ChatGPT can ask the user before running it |
| **Errors** | Throws "bad action", which the model can't fix | Returns a clear message with the next step ("No note has the id ... Call list_notes ...") |
| **Output** | Raw JSON | A short sentence for the reader, plus `structuredContent` that matches an output schema |

## Why the good version gets called correctly more often

- **The model picks tools by reading their names and descriptions.** "Save a new sales note ... when the user asks you to write down or remember something" matches what a user actually says. A tool called `notes` with no description matches nothing in particular.
- **Tight schemas catch mistakes before they happen.** If the model sends a made-up id, the id format is rejected straight away with a message that says what an id looks like.
- **Recoverable errors let the model fix itself.** A not-found message that says "call list_notes" leads the model to the right next call, instead of an error it can't understand.
- **Annotations protect the user.** Because `delete_note` is marked destructive, clients can ask the user before deleting, and read-only tools can run without asking.
