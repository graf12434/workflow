-- v3.1: позначка "Без БР" для записів журналу — подія внесена неофіційно й має бути
-- оформлена пізніше. Сайт показує такі записи в окремій картці й виділяє їх у таблиці;
-- оформили — у записі знімають галочку.
--
-- ПОРЯДОК: спершу виконати цей файл, потім переносити v3.1 на сайт (інакше нова подія
-- не збережеться: сайт надсилає поле no_br, якого ще немає).
-- Виконати один раз у Supabase SQL Editor. Повторний запуск безпечний.

alter table public.workflow_records
  add column if not exists no_br boolean not null default false;

-- Швидкий пошук неоформлених записів
create index if not exists workflow_records_no_br_idx
  on public.workflow_records (date)
  where no_br;

-- Перевірка: стовпчик є, неоформлених записів поки 0
select count(*) filter (where no_br) as no_br_records, count(*) as all_records
from public.workflow_records;
