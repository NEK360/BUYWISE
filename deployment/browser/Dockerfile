# Dedicated Chromium sidecar for BUYWISE marketplace connectors.
# CDP is reachable only over Render's private network; this image publishes no
# public web endpoint and does not bundle credentials or a pre-authenticated profile.
FROM python:3.12-slim-trixie@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016

ENV DEBIAN_FRONTEND=noninteractive \
    HOME=/home/browser \
    PORT=9222 \
    CHROME_SCRAPING_PROFILE=/tmp/buywise-chrome-profile

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates \
      chromium \
      curl \
      dumb-init \
      fonts-liberation \
      fonts-noto-color-emoji \
      xauth \
      xvfb \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 10001 browser \
 && useradd --system --uid 10001 --gid browser --create-home --home-dir /home/browser browser \
 && mkdir -p /tmp/buywise-chrome-profile \
 && chown -R browser:browser /home/browser /tmp/buywise-chrome-profile

COPY deployment/browser/start-chrome-cdp.sh /usr/local/bin/start-chrome-cdp
RUN chmod 0755 /usr/local/bin/start-chrome-cdp

USER browser
WORKDIR /home/browser

# Render Private Service: this port is internal-only. Never publish it as a
# public web service; unauthenticated CDP grants full control of the profile.
EXPOSE 9222/tcp

HEALTHCHECK --interval=15s --timeout=4s --start-period=30s --retries=3 \
  CMD curl --fail --silent --show-error http://127.0.0.1:9222/json/version >/dev/null || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["/usr/local/bin/start-chrome-cdp"]
