# The voice container (research.md, "Spoken voice on the server"): Piper with one English voice inside the image,
# so it needs no internet when it runs and the voice cannot change under it.
# Piper is GPL-3.0-or-later; it runs here as its own program that the core only talks to over HTTP. See NOTICE.md.
FROM python:3.12.13-slim@sha256:229a2c5bfa27522db7815ea81f9bed70af17ccb9de9fc7ad142b1877b5830d36

ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
RUN pip install 'piper-tts[http]==1.9.2'
# The voice: public domain (its model card says so; trained from scratch on the public-domain LJ Speech data).
ENV VOICE=en_US-ljspeech-high
RUN python -m piper.download_voices --download-dir /voices ${VOICE} \
    && python -c "import urllib.request; urllib.request.urlretrieve('https://huggingface.co/rhasspy/piper-voices/raw/main/en/en_US/ljspeech/high/MODEL_CARD', '/voices/MODEL_CARD')" \
    && chmod -R a+rX /voices
COPY NOTICE.md /voices/NOTICE.md

USER 1000:1000
EXPOSE 5000
CMD ["sh", "-c", "exec python -m piper.http_server -m /voices/${VOICE}.onnx --host 0.0.0.0 --port 5000"]
