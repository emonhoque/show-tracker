# Security policy

## Supported versions

Security fixes are provided for the current maintained version of Show Tracker (version 2). Version 1 is no longer maintained.

## Reporting a vulnerability

Please report security problems privately through
[GitHub's private vulnerability reporting](https://github.com/emonhoque/show-tracker/security/advisories/new).
Don't open a public issue, pull request or discussion for them.

A useful report includes:

- what is affected (a page, an API route, a database function or policy, a script) and the commit or release you looked at;
- the steps to reproduce it;
- what an attacker could read or change as a result.

Please test only against a copy you run yourself (see [Run it locally](README.md#run-it-locally)), not against
deployments you don't operate, and don't access or keep other people's data.

If you find a credential, key or personal data in the repository or its history, report it the same way and don't
copy it into the report.

## What to expect

Reports are read and handled by the maintainer on a best-effort basis. You'll get a reply in the advisory, a fix
where one is needed, and credit in the advisory if you'd like it.

## Scope

In scope: the code and database migrations in this repository. Out of scope: the services it builds on (Supabase,
Vercel, Spotify, Apple), and the companion Discord bot, which is not part of this repository.
