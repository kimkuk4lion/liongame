ALTER TABLE "lion_members"
    ADD COLUMN "points" integer NOT NULL DEFAULT 0 CHECK ("points" >= 0),
    ADD COLUMN "practice_games" integer NOT NULL DEFAULT 0,
    ADD COLUMN "multi_wins" integer NOT NULL DEFAULT 0,
    ADD COLUMN "background_skin" text,
    ADD COLUMN "marble_skin" text;

CREATE TABLE "lion_member_skins" (
    "member_id" bigint NOT NULL REFERENCES "lion_members"("id") ON DELETE CASCADE,
    "skin_id" text NOT NULL,
    "purchased_at" timestamptz(6) NOT NULL DEFAULT now(),
    CONSTRAINT "lion_member_skins_pkey" PRIMARY KEY ("member_id", "skin_id")
);
