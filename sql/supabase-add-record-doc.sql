-- v3.7: документ до запису журналу — номер і дата, від якої він.
-- Обидва поля необов'язкові. На сайті: два поля у формі запису, іконка "Документ" у рядку
-- журналу (спливаюча плашка) і рядок у картці засобу.
-- Історія змін (snapshot) підхоплює нові поля сама; get_senior_works їх не віддає.
--
-- ПОРЯДОК: спершу виконати цей файл, потім переносити v3.7 на сайт (інакше запис
-- не збережеться: сайт надсилає поля doc_number і doc_date, яких ще немає).
-- Виконати один раз у Supabase SQL Editor. Повторний запуск безпечний.

alter table public.workflow_records
  add column if not exists doc_number text,
  add column if not exists doc_date date;

alter table public.workflow_records
  drop constraint if exists workflow_records_doc_number_len;
alter table public.workflow_records
  add constraint workflow_records_doc_number_len
  check (doc_number is null or char_length(doc_number) between 1 and 64);

-- Перевірка: стовпчики є
select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'workflow_records'
  and column_name in ('doc_number', 'doc_date')
order by 1;
