# PMS & tDCS 2027 conference website

Live site: https://kkutdcs.github.io · Test site: https://kkutdcs.github.io/preview (repo `kkutdcs/preview`)

Source material (logos, photos): the kkutdcs folder in Google Drive.

Built with Jekyll, which GitHub Pages runs automatically. There is nothing to install.

## Where to change things

| To change | Edit |
|---|---|
| Dates, venue, contact email, fees note, signup link, open/closed | `_data/site.yml` |
| Ways to attend | `formats` in `_data/site.yml` |
| The two days and their topics | `_data/days.yml` |
| Sessions | `_data/schedule.yml` |
| Speakers (photo goes in `assets/speakers/`) | `_data/speakers.yml` |
| Sponsors (logo goes in `assets/sponsors/`) | `_data/sponsors.yml` |
| Poster (files go in `assets/poster/`) | `poster` in `_data/site.yml` |
| PMS and tDCS drawings | `_includes/art-pms.svg`, `_includes/art-tdcs.svg` |
| Colours and font | top of `assets/css/site.css` |
| Page layout | `index.html`, `register/index.html`, `_includes/`, `_layouts/` |

### Registration
- `_data/site.yml`, `registration.status`: `open`, `closed` or `soon`. This only changes the buttons.
- The dates and seat numbers that open and close the form are in the "Settings" tab of the registration Google Sheet.
- `register/form/` is the signup form and `register/pay/` is where people add a payment slip later. Their choices, bank account and notes are in `_data/form.yml`.
- `api` in `_data/form.yml` is the web app address of `apps-script/Code.gs`, which runs in the organiser's Google account. After changing `Code.gs`, paste it into the Apps Script project, then Deploy > Manage deployments > edit > New version. The address stays the same.
- Tests: `node --test apps-script/test/registration.test.js`

## Live and test sites
Both repos hold the same files. The only difference is in `_config.yml`: the test site has `baseurl: "/preview"` and `preview: true`, which adds a red TEST banner and hides it from search engines.

Workflow: change the test site first, check it, then copy every file except `_config.yml` to the live repo.

## Local preview (optional)
`gem install jekyll && jekyll serve`
