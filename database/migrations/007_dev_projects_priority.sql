-- 开发项目增加优先级字段（高/中/低），用于列表排序与展示
ALTER TABLE dev_projects ADD COLUMN priority TEXT NOT NULL DEFAULT 'medium';