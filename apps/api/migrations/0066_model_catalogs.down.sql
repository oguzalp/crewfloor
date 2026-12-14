DROP INDEX commands_pending_models_list;
DELETE FROM commands WHERE type = 'models.list';
DROP TABLE model_catalogs;
