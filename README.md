# جانتم

The app. Installable from https://baselcafka.github.io/jantem/ on his phone.

`poll.yml` checks the Drive inbox every 5 minutes and dispatches the processing
workflow in `baselcafka/jantem-engine`. `status.json` lives on the `status`
branch and the app reads it from there, so status updates never rebuild the site.
