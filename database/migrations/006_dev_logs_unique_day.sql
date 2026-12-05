-- 同一个项目同一天的日志只保留一条：
-- 1) 把重复日期里所有非空内容按创建时间拼接，写进该组保留的那条（每组 id 最小的）
-- 2) 其余重复记录软删除
UPDATE dev_logs
SET content = (
  SELECT group_concat(trim(content), char(10) || char(10))
  FROM (
    SELECT content FROM dev_logs AS inner_log
    WHERE inner_log.project_id = dev_logs.project_id
      AND inner_log.log_date = dev_logs.log_date
      AND inner_log.deleted_at IS NULL
      AND length(trim(inner_log.content)) > 0
    ORDER BY inner_log.created_at
  )
)
WHERE deleted_at IS NULL
  AND id IN (
    SELECT MIN(id) FROM dev_logs
    WHERE deleted_at IS NULL
    GROUP BY project_id, log_date
    HAVING COUNT(*) > 1
  );

UPDATE dev_logs
SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE deleted_at IS NULL
  AND id NOT IN (
    SELECT MIN(id) FROM dev_logs
    WHERE deleted_at IS NULL
    GROUP BY project_id, log_date
  );
