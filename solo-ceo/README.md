# SoloCEO

**Run a company by yourself, from chat.** Describe your business in your own language. You are the CEO;
you get a CTO and departments of AI employees whose work is reviewed by their managers.

## Get started

The setup steps are on the [project page](https://github.com/amanamirlhr/company-os#soloceo-the-instructions-only-edition).
After setup, open a new chat.

## Use it

    /solo-ceo:start I run a small bakery from home and take orders on social media

Then talk to your company:

    /solo-ceo:ceo hire someone for social media
    /solo-ceo:ceo what needs my decision?
    /solo-ceo:work write three post drafts for next week
    /solo-ceo:meeting should we start with SEO or social media?
    /solo-ceo:dashboard create my dashboard

## What you get

- A company profile and knowledge base, built from your website if you have one
- Departments with named employees and reporting lines, plus custom departments
- Work that ends in real files (or git commits for code), reviewed by a manager; code is also tested by QA
- Approvals that you decide, meetings with disagreements recorded, and reports
- A **company memory in plain Markdown files** in a `SoloCEO/` folder you can read and keep
- An **optional dashboard** as a private artifact with its own live database, where you can follow work,
  give orders and approve requests. Claude updates it and can improve it when you ask

## Please know this

- The employees are AI. They make mistakes, including in reviews. Check important work.
- **The rules are instructions that the AI follows. They are not a technical lock.** Keep your tool's
  permission prompts on, and keep code in git.
- Work happens when you ask. This edition has no background scheduler or spending limit.
- Nothing is connected to your social accounts, email or money. You publish, send and pay yourself.
- The dashboard needs an environment where Claude can publish artifacts with a database. Without it,
  everything else works from chat. Orders and decisions made in the dashboard are applied the next time
  you talk to your company, after you confirm them.
- Agents work in Claude Code and, according to Claude's plugin documentation, in Cowork. They are ignored
  in regular chat. This plugin has not yet been tested in Cowork.
- Each agent run uses your Claude usage.

## Privacy

[Privacy policy](https://github.com/amanamirlhr/company-os/blob/main/solo-ceo/PRIVACY.md) ·
[Anthropic's privacy policy](https://www.anthropic.com/legal/privacy) ·
[Questions and issues](https://github.com/amanamirlhr/company-os/issues)

The plugin contains only instructions. It runs no code of its own and its author collects nothing. Your
company files stay in your folder. If you create a dashboard, a copy of the company records is stored in
that private artifact. When needed, agents use Claude's web tools to search and read web pages, such as
your website; search terms may include details about your business. What Claude reads while working is
handled like any Claude conversation. Do not put passwords or private customer data in the company files.

## License

MIT. A community project, not made or endorsed by Anthropic.
