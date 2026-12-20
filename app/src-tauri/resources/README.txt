Bundled data for Animus Browser.

lore.db   The lore database built by tools/content/build_db.py (read-only at runtime).
media/    Freely licensed images referenced by the asset table and by image.path values.

Everything in this folder is bundled with the app. At runtime the app also honours
ANIMUS_LORE_DB (path to a lore.db) and ANIMUS_MEDIA_DIR (path to a media folder).
