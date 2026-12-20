-- Improve PostgreSQL full-text search:
--  * split URLs into words so host and path segments are searchable,
--  * index the newer "metaDescription" field,
--  * provide a prefix-aware tsquery builder so partial words still match.

-- Turns free text into a tsquery where every term is matched as a prefix:
-- "lost lemon" -> 'lost':* & 'lemon':*.
-- Lexemes come from to_tsvector, so they are already stemmed and lowercased;
-- they are quoted (and escaped) because the tsquery syntax treats some of the
-- characters a lexeme can contain (dots, @, :, ') as operators.
CREATE OR REPLACE FUNCTION to_prefix_tsquery(config regconfig, query text)
RETURNS tsquery AS $$
  SELECT (
    string_agg(
      '''' || replace(replace(lexeme, '\', '\\'), '''', '\''') || ''':*',
      ' & '
    )
  )::tsquery
  FROM unnest(tsvector_to_array(to_tsvector(config, query))) AS t(lexeme);
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION update_link_search_vector()
RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.name, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.url, '')), 'B') ||
    setweight(to_tsvector('english', regexp_replace(coalesce(NEW.url, ''), '[^[:alnum:]]+', ' ', 'g')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.description, '')), 'C') ||
    setweight(to_tsvector('english', coalesce(NEW."metaDescription", '')), 'C') ||
    setweight(to_tsvector('english', coalesce(NEW."textContent", '')), 'D');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS link_search_vector_update ON "Link";
CREATE TRIGGER link_search_vector_update
  BEFORE INSERT OR UPDATE OF name, url, description, "metaDescription", "textContent"
  ON "Link"
  FOR EACH ROW
  EXECUTE FUNCTION update_link_search_vector();

-- Recompute every row with the new definition. One full table pass; links are
-- only rewritten when this migration runs.
UPDATE "Link" SET search_vector =
  setweight(to_tsvector('english', coalesce(name, '')), 'A') ||
  setweight(to_tsvector('english', coalesce(url, '')), 'B') ||
  setweight(to_tsvector('english', regexp_replace(coalesce(url, ''), '[^[:alnum:]]+', ' ', 'g')), 'B') ||
  setweight(to_tsvector('english', coalesce(description, '')), 'C') ||
  setweight(to_tsvector('english', coalesce("metaDescription", '')), 'C') ||
  setweight(to_tsvector('english', coalesce("textContent", '')), 'D');
