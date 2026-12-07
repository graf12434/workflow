-- v3.7 (доповнення): позначка засобу "Не потребує документа".
-- Журнал показує картку "Без документа": засоби в строю (status = 'in_formation'), в останньому
-- записі "Розгорнуто"/"Переміщено" яких не заповнено № або дату документа. Засоби з цією
-- позначкою (індивідуальні портативні тощо) туди не потрапляють. Ставиться в формі засобу.
--
-- ПОРЯДОК: спершу виконати цей файл, потім переносити оновлену v3.7 на сайт (інакше засіб
-- не збережеться: сайт надсилає поле doc_not_required, якого ще немає).
-- Виконати один раз у Supabase SQL Editor. Повторний запуск безпечний.

alter table public.workflow_reb_far
  add column if not exists doc_not_required boolean not null default false;

-- Перевірка: стовпчик є, позначених засобів поки 0
select count(*) filter (where doc_not_required) as doc_not_required, count(*) as all_devices
from public.workflow_reb_far;
