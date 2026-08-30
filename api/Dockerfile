FROM python:3.12-slim

# Tesseract gives the OCR path a real engine inside the container; the app also
# accepts rapidocr-onnxruntime and degrades to a named OCR_UNAVAILABLE failure
# if neither is present.
RUN apt-get update && apt-get install -y --no-install-recommends \
        tesseract-ocr tesseract-ocr-eng libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt pytesseract==0.3.13

COPY . .

RUN mkdir -p /data/documents && \
    useradd --create-home --uid 1001 eci && \
    chown -R eci:eci /app /data
USER eci

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
