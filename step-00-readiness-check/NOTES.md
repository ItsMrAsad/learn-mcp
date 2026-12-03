# Step 00: Readiness Check

**Done when:** my fork is cloned and set up with Claude, my tools print the right versions, and this file is committed, tagged `step-00-done` and pushed to my fork.

## My tool versions

| Tool | Version | Needed | OK? |
| --- | --- | --- | --- |
| node | v26.14.0 | 24.22.1 or later | ✅ |
| npm | 11.17.0 | any | ✅ |
| git | 2.54.0 | any | ✅ |
| wrangler | 4.170.0 | any | ✅ |

I updated Node.js from v24.15.0 with `winget upgrade OpenJS.NodeJS.LTS`, because the MCP Inspector needs 24.22.1 or later.

## The seven checks

| Check                | Passed? | What I read |
| ---                  | ---     | --- |
| 1. Git and GitHub    | Yes        (by committing, tagging and pushing this file in GitHub Desktop) | - |
| 2. The terminal      | Yes     | - |
| 3. Reading TypeScript| Yes    | - |
| 4. HTTP, JSON and APIs| Skipped | Will learn while building, from book 14.7 |
| 5. SQL basics        | Skipped | Will learn before step 5, from book 19.2 and 19.3 |
| 6. Keeping secrets safe| partly known  |  |
| 7. Working with Claude | Yes    | - |

### What I learned in the checks

- **The terminal:** a variable set with `$env:NAME = "value"` only lives in that one terminal window. A new window starts fresh, so the value is gone. That is why secrets go in a file (`.dev.vars`) instead of being typed in the terminal.
- **Setup:** Claude writes the code, but I review, commit, tag and push myself in GitHub Desktop. Claude never commits.

## Reflection

<!-- Write these three lines yourself, in your own words. -->

- What I learned: i learned abouutthis bootcamp and workrs
- What was hard and how I got past it: the hard part is we have to do something byslef also and have to Read andunderstannd more 
- What I will learn next on my own: i will learn about the the sql and https 
