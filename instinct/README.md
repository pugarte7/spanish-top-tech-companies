# Instinct: which company is this

An outside agent looks for the website and the LinkedIn page of the companies
we hold neither for: without one of the two, nothing of a company is
published. `verify/` is the contract with it; change the brief and the schema
together.

- `verify/brief.md`: what the agent is given, word for word.
- `verify/schema.json`: the JSON it must answer with.

## Flow

`.github/workflows/verify.yml` runs `scripts/verify.py` daily and by hand. It
needs the secret `DATA_ISSUES_TOKEN`: a fine-grained token with Issues read
and write on the private repo only.

1. It lists the unverified companies of the CSV, those with most salaries
   first, without the ones the agent could not find in the last 180 days.
2. It opens issues of up to 50 companies, labelled `verify`, in the private
   repo `pugarte7/spanish-top-tech-companies-data`, leaving out those already
   asked. The agent sees only that repo's newest 100 issues, so no more than
   80 are ever open there. The body holds the input block of `verify/brief.md`.
3. The agent answers with one comment, as `pugarte7`, holding one JSON block
   that follows `verify/schema.json`, or a line starting `NEEDS_HUMAN` and
   why. It cannot label issues, so it does not.
4. The next run reads every open `verify` issue. Only the newest answer by
   `pugarte7` counts: other accounts are ignored, and so are its comments
   without a JSON block. No answer yet: the issue is left as it is. The run's
   own comments are `pugarte7`'s too (the token's owner) and carry
   `verify.MARK`; an answer older than one of them was already handled.
5. What passes is typed into the CSV, in its empty fields only, and pushed
   (`scripts/private_data.sh push`); a company not found is dated in
   `data/verify.json` on main. The issue is closed only after both are saved.
   A bad answer or `NEEDS_HUMAN` gets a comment and `needs-human` and stays
   open; a new answer below it is read again.

## What we check, without trusting the agent

- The comment is `pugarte7`'s, parses and follows the schema; otherwise
  `needs-human` and nothing is written.
- The answer is about a company the issue asked about.
- A website or a LinkedIn page comes with its evidence, and nothing found
  comes with the reason.
- The website is the company's own, not its profile on another site, and the
  LinkedIn page is a company's, never a person's.
- A value on file is never overwritten.

`python3 tests/test_verify.py` checks the brief's example against the schema;
`python3 scripts/verify.py check ANSWER.json` checks any answer.
