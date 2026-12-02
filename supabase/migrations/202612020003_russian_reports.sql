begin;

-- Russian reporting names are live views of the original application tables.
-- PostgreSQL 15+ security_invoker keeps their existing access rules in force.
create schema if not exists reports;
comment on schema reports is 'Отчёты SkillBarter: русские названия таблиц и столбцов для просмотра данных.';
revoke all on schema reports from public, anon, authenticated, service_role;
grant usage on schema reports to service_role;

create or replace view reports."Участники" with (security_invoker = true) as
select "id" as "ID участника",
  "email" as "Почта",
  "name" as "Имя",
  "profile" as "Профиль",
  "role" as "Роль",
  "created_at" as "Создан",
  "updated_at" as "Обновлён"
from public.profiles;
comment on view reports."Участники" is 'Русское представление public.profiles. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Участники" from public, anon, authenticated, service_role;
grant select on reports."Участники" to service_role;

create or replace view reports."Отзывы" with (security_invoker = true) as
select "id" as "ID отзыва",
  "author_id" as "ID автора",
  "author_name" as "Автор",
  "rating" as "Оценка",
  "text" as "Текст",
  "created_at" as "Дата"
from public.reviews;
comment on view reports."Отзывы" is 'Русское представление public.reviews. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Отзывы" from public, anon, authenticated, service_role;
grant select on reports."Отзывы" to service_role;

create or replace view reports."Избранное" with (security_invoker = true) as
select "user_email" as "Почта участника",
  "offer_id" as "ID услуги",
  "first_observed_at" as "Впервые замечено"
from public.favorites;
comment on view reports."Избранное" is 'Русское представление public.favorites. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Избранное" from public, anon, authenticated, service_role;
grant select on reports."Избранное" to service_role;

create or replace view reports."Счета участников" with (security_invoker = true) as
select "email" as "Почта",
  "name" as "Имя",
  "user_id" as "ID участника",
  "created_at" as "Создан"
from public.wallet_accounts;
comment on view reports."Счета участников" is 'Русское представление public.wallet_accounts. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Счета участников" from public, anon, authenticated, service_role;
grant select on reports."Счета участников" to service_role;

create or replace view reports."Операции с минутами" with (security_invoker = true) as
select "id" as "ID операции",
  "type" as "Код операции",
  "operation_label" as "Операция",
  "from_email" as "Отправитель",
  "to_email" as "Получатель",
  "minutes" as "Минуты",
  "note" as "Назначение",
  "offer_id" as "ID услуги",
  "request_id" as "ID заявки",
  "reverses" as "Исходная операция",
  "admin_email" as "Администратор",
  "reason" as "Причина",
  "created_at" as "Дата"
from public.wallet_transactions;
comment on view reports."Операции с минутами" is 'Русское представление public.wallet_transactions. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Операции с минутами" from public, anon, authenticated, service_role;
grant select on reports."Операции с минутами" to service_role;

create or replace view reports."Балансы" with (security_invoker = true) as
select "email" as "Почта",
  "name" as "Имя",
  "total_minutes" as "Всего минут",
  "reserved_minutes" as "В резерве",
  "available_minutes" as "Доступно",
  "received_minutes" as "Получено",
  "sent_minutes" as "Отправлено",
  "bonus_minutes" as "Стартовый бонус"
from public.wallet_balances;
comment on view reports."Балансы" is 'Русское представление public.wallet_balances. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Балансы" from public, anon, authenticated, service_role;
grant select on reports."Балансы" to service_role;

create or replace view reports."Резервы минут" with (security_invoker = true) as
select "request_id" as "ID заявки",
  "customer_email" as "Заказчик",
  "provider_email" as "Исполнитель",
  "minutes" as "Минуты",
  "status" as "Статус",
  "reserved_at" as "Начало резерва",
  "updated_at" as "Обновлён"
from public.wallet_reservations;
comment on view reports."Резервы минут" is 'Русское представление public.wallet_reservations. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Резервы минут" from public, anon, authenticated, service_role;
grant select on reports."Резервы минут" to service_role;

create or replace view reports."Заявки" with (security_invoker = true) as
select "id" as "ID заявки",
  "offer_id" as "ID услуги",
  "title" as "Услуга",
  "category" as "Категория",
  "customer_email" as "Почта заказчика",
  "customer_name" as "Заказчик",
  "provider_email" as "Почта исполнителя",
  "provider_name" as "Исполнитель",
  "minutes" as "Минуты",
  "status" as "Код статуса",
  "status_label" as "Статус",
  "scheduled_at" as "Время занятия",
  "created_at" as "Создана",
  "updated_at" as "Обновлена",
  "refunded_minutes" as "Возвращено минут"
from public.service_requests;
comment on view reports."Заявки" is 'Русское представление public.service_requests. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Заявки" from public, anon, authenticated, service_role;
grant select on reports."Заявки" to service_role;

create or replace view reports."История статусов заявок" with (security_invoker = true) as
select "request_id" as "ID заявки",
  "event_index" as "Номер события",
  "status" as "Статус",
  "previous_status" as "Предыдущий статус",
  "actor_email" as "Кто изменил",
  "reason" as "Причина",
  "created_at" as "Дата"
from public.request_status_history;
comment on view reports."История статусов заявок" is 'Русское представление public.request_status_history. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."История статусов заявок" from public, anon, authenticated, service_role;
grant select on reports."История статусов заявок" to service_role;

create or replace view reports."Сообщения по заявкам" with (security_invoker = true) as
select "id" as "ID сообщения",
  "request_id" as "ID заявки",
  "author_email" as "Почта автора",
  "author_name" as "Автор",
  "text" as "Текст",
  "read_by" as "Кто прочитал",
  "created_at" as "Дата"
from public.request_messages;
comment on view reports."Сообщения по заявкам" is 'Русское представление public.request_messages. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Сообщения по заявкам" from public, anon, authenticated, service_role;
grant select on reports."Сообщения по заявкам" to service_role;

create or replace view reports."Уведомления" with (security_invoker = true) as
select "id" as "ID уведомления",
  "recipient_email" as "Получатель",
  "request_id" as "ID заявки",
  "case_id" as "ID обращения",
  "type" as "Тип",
  "text" as "Текст",
  "metadata" as "Параметры",
  "created_at" as "Создано",
  "read_at" as "Прочитано"
from public.notifications;
comment on view reports."Уведомления" is 'Русское представление public.notifications. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Уведомления" from public, anon, authenticated, service_role;
grant select on reports."Уведомления" to service_role;

create or replace view reports."Календари" with (security_invoker = true) as
select "owner_email" as "Почта владельца",
  "time_zone" as "Часовой пояс"
from public.availability_calendars;
comment on view reports."Календари" is 'Русское представление public.availability_calendars. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Календари" from public, anon, authenticated, service_role;
grant select on reports."Календари" to service_role;

create or replace view reports."Свободное время" with (security_invoker = true) as
select "owner_email" as "Почта владельца",
  "id" as "ID интервала",
  "start_at" as "Начало",
  "end_at" as "Окончание"
from public.availability_windows;
comment on view reports."Свободное время" is 'Русское представление public.availability_windows. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Свободное время" from public, anon, authenticated, service_role;
grant select on reports."Свободное время" to service_role;

create or replace view reports."Жалобы" with (security_invoker = true) as
select "id" as "ID обращения",
  "request_id" as "ID заявки",
  "title" as "Тема",
  "reporter_email" as "Почта автора",
  "reporter_name" as "Автор",
  "customer_email" as "Заказчик",
  "provider_email" as "Исполнитель",
  "text" as "Текст",
  "status" as "Код статуса",
  "status_label" as "Статус",
  "resolution_action" as "Решение",
  "resolution_reason" as "Причина решения",
  "resolution_minutes" as "Возвращено минут",
  "resolved_by" as "Кто рассмотрел",
  "resolved_at" as "Дата решения",
  "created_at" as "Создана",
  "updated_at" as "Обновлена"
from public.complaints;
comment on view reports."Жалобы" is 'Русское представление public.complaints. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Жалобы" from public, anon, authenticated, service_role;
grant select on reports."Жалобы" to service_role;

create or replace view reports."Сообщения поддержки" with (security_invoker = true) as
select "id" as "ID сообщения",
  "case_id" as "ID обращения",
  "author_email" as "Почта автора",
  "author_name" as "Автор",
  "text" as "Текст",
  "read_by" as "Кто прочитал",
  "created_at" as "Дата"
from public.support_messages;
comment on view reports."Сообщения поддержки" is 'Русское представление public.support_messages. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Сообщения поддержки" from public, anon, authenticated, service_role;
grant select on reports."Сообщения поддержки" to service_role;

create or replace view reports."Действия администратора" with (security_invoker = true) as
select "id" as "ID действия",
  "actor_email" as "Администратор",
  "action" as "Действие",
  "reason" as "Причина",
  "request_id" as "ID заявки",
  "case_id" as "ID обращения",
  "from_email" as "Отправитель",
  "to_email" as "Получатель",
  "minutes" as "Минуты",
  "status" as "Статус",
  "details" as "Подробности",
  "created_at" as "Дата"
from public.admin_actions;
comment on view reports."Действия администратора" is 'Русское представление public.admin_actions. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Действия администратора" from public, anon, authenticated, service_role;
grant select on reports."Действия администратора" to service_role;

create or replace view reports."Услуги" with (security_invoker = true) as
select "id" as "ID услуги",
  "owner_email" as "Почта автора",
  "owner_name" as "Автор",
  "title" as "Название",
  "description" as "Описание",
  "category" as "Категория",
  "format" as "Формат",
  "level" as "Уровень",
  "city" as "Город",
  "language" as "Язык",
  "min_minutes" as "Минимум минут",
  "max_minutes" as "Максимум минут",
  "created_at" as "Создана",
  "updated_at" as "Обновлена"
from public.service_offers;
comment on view reports."Услуги" is 'Русское представление public.service_offers. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Услуги" from public, anon, authenticated, service_role;
grant select on reports."Услуги" to service_role;

create or replace view reports."Журнал операций" with (security_invoker = true) as
select "id" as "ID записи",
  "created_at" as "Дата",
  "transaction_id" as "ID транзакции",
  "entity_table" as "Таблица",
  "entity_id" as "ID объекта",
  "entity_key" as "Ключ объекта",
  "operation" as "Операция",
  "actor_id" as "ID участника",
  "actor_email" as "Кто выполнил",
  "action" as "Действие сайта",
  "operation_id" as "ID команды",
  "state_revision" as "Ревизия данных",
  "request_id" as "ID заявки",
  "offer_id" as "ID услуги",
  "before_data" as "До изменения",
  "after_data" as "После изменения"
from public.operation_log;
comment on view reports."Журнал операций" is 'Русское представление public.operation_log. Данные обновляются автоматически; изменяйте их через сайт.';
revoke all on reports."Журнал операций" from public, anon, authenticated, service_role;
grant select on reports."Журнал операций" to service_role;

notify pgrst, 'reload schema';
commit;

