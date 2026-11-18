"""One lock for lazy imports of transformers.

The warm-up thread and a health check can both load a model at the same time. Two
threads importing `transformers` at once can see a half-initialised module, which
surfaces as "cannot import name 'AutoModelForCausalLM'". Every lazy import goes through
this lock.
"""

import threading

HF_IMPORT_LOCK = threading.RLock()
