-- Нормальные названия стилей: display_name = name.
-- Решение владельца 07.12.2026: в UI показываем понятное название стиля,
-- а не продающее «Миланская нежность».
UPDATE styles SET display_name = name WHERE display_name IS DISTINCT FROM name;
