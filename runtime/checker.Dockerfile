# Build requires a verified immutable official Python base reference.
ARG PYTHON_BASE
FROM ${PYTHON_BASE}
WORKDIR /opt/gbrain-checker
COPY runtime/candidate-check.py runtime/release-admission.py ./
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER 10001:10001
# The native scheduler invokes the checker. Idle container has no exposed port.
CMD ["sleep", "infinity"]
