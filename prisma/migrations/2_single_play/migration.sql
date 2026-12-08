ALTER TABLE "lion_members"
    ADD COLUMN "single_games" integer NOT NULL DEFAULT 0;

ALTER TABLE "lion_results"
    DROP CONSTRAINT "lion_results_mode_check",
    ADD CONSTRAINT "lion_results_mode_check" CHECK ("mode" IN ('practice', 'single', 'multi'));
