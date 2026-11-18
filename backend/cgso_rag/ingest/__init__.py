"""Layer 1 — document ingestion: parse, sanitize, chunk, embed, store.

Pipeline for one file:  router -> parser (ContentBlock stream) -> sanitizer
(quarantine + security log) -> contextual proposition chunker -> embedder -> LanceDB.
"""
