# The speech container (research.md M8): faster-whisper with the English base model inside the image,
# so it needs no internet when it runs and the model cannot change under it.
FROM python:3.12.13-slim

ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 HF_HUB_OFFLINE=0
RUN pip install faster-whisper==1.2.1
ENV SPEECH_MODEL=base.en
RUN python -c "from faster_whisper import WhisperModel; WhisperModel('${SPEECH_MODEL}', device='cpu', compute_type='int8', download_root='/models')" \
    && chmod -R a+rX /models
ENV HF_HUB_OFFLINE=1

WORKDIR /app
COPY server.py .
USER 1000:1000
EXPOSE 9000
CMD ["python", "server.py"]
