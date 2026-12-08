CREATE TABLE IF NOT EXISTS users (
 id VARCHAR(64) PRIMARY KEY, email VARCHAR(200) NOT NULL UNIQUE,
 name VARCHAR(40) NOT NULL UNIQUE, password VARCHAR(200) NOT NULL,
 role VARCHAR(20) NOT NULL DEFAULT 'user', permissions JSON NOT NULL,
 must_change TINYINT NOT NULL DEFAULT 0, created VARCHAR(30) NOT NULL,
 superadmin_slot TINYINT GENERATED ALWAYS AS (CASE WHEN role='superadmin' THEN 1 ELSE NULL END) STORED,
 UNIQUE KEY singleton_superadmin (superadmin_slot)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS sessions (
 token CHAR(64) PRIMARY KEY, user_id VARCHAR(64) NOT NULL, csrf CHAR(64) NOT NULL, expires BIGINT NOT NULL,
 INDEX session_user (user_id), FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS categories (
 id VARCHAR(64) PRIMARY KEY, name VARCHAR(40) NOT NULL UNIQUE, group_name VARCHAR(40) NOT NULL,
 icon VARCHAR(64) NOT NULL, position BIGINT NOT NULL
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS prompts (
 id VARCHAR(64) PRIMARY KEY, owner_id VARCHAR(64), data JSON NOT NULL,
 status VARCHAR(20) NOT NULL, previous_status VARCHAR(20), review_note TEXT NOT NULL,
 version INT NOT NULL DEFAULT 1, created VARCHAR(30) NOT NULL, updated VARCHAR(30) NOT NULL,
 copies INT NOT NULL DEFAULT 0,
 source_id VARCHAR(64) GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(data,'$.sourceId'))) STORED,
 UNIQUE KEY public_source (source_id), INDEX prompts_status (status), INDEX prompts_owner (owner_id),
 FOREIGN KEY (owner_id) REFERENCES users(id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS favorites (
 user_id VARCHAR(64) NOT NULL, prompt_id VARCHAR(64) NOT NULL, folder VARCHAR(40) NOT NULL DEFAULT '默认收藏', created VARCHAR(30) NOT NULL,
 PRIMARY KEY (user_id,prompt_id), FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
 FOREIGN KEY (prompt_id) REFERENCES prompts(id) ON DELETE CASCADE
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS revisions (
 id BIGINT AUTO_INCREMENT PRIMARY KEY, prompt_id VARCHAR(64) NOT NULL, data JSON NOT NULL,
 status VARCHAR(20) NOT NULL, version INT NOT NULL, actor VARCHAR(64), created VARCHAR(30) NOT NULL,
 INDEX revision_prompt(prompt_id), FOREIGN KEY(prompt_id) REFERENCES prompts(id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS audit (
 id BIGINT AUTO_INCREMENT PRIMARY KEY, actor VARCHAR(64), action VARCHAR(40) NOT NULL, target VARCHAR(200) NOT NULL, created VARCHAR(30) NOT NULL
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS email_codes (
 id VARCHAR(64) PRIMARY KEY, email VARCHAR(200) NOT NULL, purpose VARCHAR(16) NOT NULL, hash CHAR(64) NOT NULL, salt CHAR(64) NOT NULL,
 expires BIGINT NOT NULL, sent BIGINT NOT NULL, attempts INT NOT NULL DEFAULT 0, consumed TINYINT NOT NULL DEFAULT 0,
 INDEX email_code_lookup(email,purpose,sent)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS metadata (
 meta_key VARCHAR(100) PRIMARY KEY, value LONGTEXT NOT NULL
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS moderation_jobs (
 id VARCHAR(64) PRIMARY KEY, prompt_id VARCHAR(64) NOT NULL, version INT NOT NULL,
 snapshot JSON NOT NULL, status VARCHAR(20) NOT NULL DEFAULT 'queued', attempts INT NOT NULL DEFAULT 0,
 lease_until BIGINT NOT NULL DEFAULT 0, lease_token VARCHAR(64), result JSON, outcome VARCHAR(20), note TEXT,
 model VARCHAR(80) NOT NULL, policy_version VARCHAR(30) NOT NULL, created VARCHAR(30) NOT NULL, updated VARCHAR(30) NOT NULL,
 UNIQUE KEY moderation_revision(prompt_id,version), INDEX moderation_queue(status,lease_until),
 FOREIGN KEY(prompt_id) REFERENCES prompts(id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS feedback (
 id VARCHAR(64) PRIMARY KEY, user_id VARCHAR(64) NOT NULL,
 title VARCHAR(100) NOT NULL, category VARCHAR(20) NOT NULL,
 status VARCHAR(20) NOT NULL DEFAULT 'open', version INT NOT NULL DEFAULT 1,
 created VARCHAR(30) NOT NULL, updated VARCHAR(30) NOT NULL,
 INDEX feedback_owner(user_id,updated), INDEX feedback_state(status,updated),
 FOREIGN KEY(user_id) REFERENCES users(id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS feedback_messages (
 id VARCHAR(64) PRIMARY KEY, feedback_id VARCHAR(64) NOT NULL,
 author_id VARCHAR(64) NOT NULL, author_name VARCHAR(40) NOT NULL,
 kind VARCHAR(20) NOT NULL, content TEXT NOT NULL, created VARCHAR(30) NOT NULL,
 INDEX feedback_message_order(feedback_id,created),
 FOREIGN KEY(feedback_id) REFERENCES feedback(id), FOREIGN KEY(author_id) REFERENCES users(id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS feedback_events (
 id BIGINT AUTO_INCREMENT PRIMARY KEY, feedback_id VARCHAR(64) NOT NULL, user_id VARCHAR(64) NOT NULL,
 created VARCHAR(30) NOT NULL, INDEX feedback_event_owner(user_id,id),
 FOREIGN KEY(feedback_id) REFERENCES feedback(id), FOREIGN KEY(user_id) REFERENCES users(id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS feedback_notifications (
 id VARCHAR(64) PRIMARY KEY, feedback_id VARCHAR(64) NOT NULL, message_id VARCHAR(64) NOT NULL UNIQUE,
 status VARCHAR(20) NOT NULL DEFAULT 'queued', attempts INT NOT NULL DEFAULT 0,
 next_attempt BIGINT NOT NULL DEFAULT 0, lease_until BIGINT NOT NULL DEFAULT 0, lease_token VARCHAR(64),
 error_note VARCHAR(200) NOT NULL DEFAULT '', created VARCHAR(30) NOT NULL, sent_at VARCHAR(30),
 INDEX feedback_mail_queue(status,next_attempt), FOREIGN KEY(feedback_id) REFERENCES feedback(id),
 FOREIGN KEY(message_id) REFERENCES feedback_messages(id)
) ENGINE=InnoDB;
