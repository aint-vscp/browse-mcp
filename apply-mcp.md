# Job Application via Playwright MCP

## How to use this with Copilot

Instead of running auto-apply.ts, ask Copilot to apply using Playwright MCP directly.
Copilot will navigate each job page, read what's on it, and fill + submit the real form.

## Workflow Copilot follows for each job

1. `playwright_navigate` → job URL
2. `playwright_snapshot` → see all elements (buttons, inputs, links)
3. Look for "Easy Apply" or "Apply" button by label/text
4. If Easy Apply → click it → snapshot modal → fill each field → next → submit
5. If external Apply → click it (new tab) → snapshot company ATS → fill form → submit
6. If neither → navigate to company's careers page → find the job → apply

## Profile to fill forms with

- **Full Name**: Vash C. Puno
- **Email**: vscpdev@gmail.com
- **Phone**: +63 951 753 8864
- **Location**: Quezon City, Metro Manila, Philippines
- **University**: Polytechnic University of the Philippines
- **Degree**: BS Computer Science (Expected July 2027)
- **GPA**: 3.8
- **LinkedIn**: https://www.linkedin.com/in/vash-puno/
- **GitHub**: https://github.com/aint-vscp
- **Portfolio**: https://vscp.dev
- **Resume**: C:\Users\Vash\career-ops\output\resumes\vash-puno-swe-v3.docx
- **Availability**: June 2026
- **Duration**: 6 months / 200 hours OJT
- **Work auth (SG)**: Student Pass / OJT visa
- **Work auth (PH)**: Filipino citizen, no visa needed
- **Salary expectation**: Paid internship (any amount)
- **Years of experience**: 1 year (internships + projects)

## Common form questions → answers

| Question | Answer |
|----------|--------|
| Are you authorized to work? | Yes (PH) / Willing to apply for OJT visa (SG) |
| Require visa sponsorship? | No (PH) / OJT visa support appreciated (SG) |
| Start date | June 2026 |
| Available for full-time? | Internship / Part-time preferred |
| GPA | 3.8 |
| Cover letter | See below |

## Cover letter template

> I am a 3rd-year BS Computer Science student at the Polytechnic University of the Philippines
> with hands-on experience in cloud automation (Azure, Docker), workflow automation (n8n),
> and blockchain systems. As Gold Microsoft Learn Student Ambassador and President of PUP MSC,
> I have led technical initiatives impacting hundreds of students.
> I am seeking a paid internship starting June 2026 to fulfill my 200-hour OJT requirement
> while contributing meaningfully to your engineering team.

## Results file
C:\Users\Vash\career-ops\internship-results-v2.md
