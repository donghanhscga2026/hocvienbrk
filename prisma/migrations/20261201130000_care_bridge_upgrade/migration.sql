-- Care Bridge nâng cấp (01/12/2026): lệnh gửi Zalo mang sẵn Zalo ID đích
-- (targetZaloUserId, từ danh sách thành viên nhóm lớp) và ảnh đính kèm
-- (imageUrl); thêm bảng lệnh đăng tin vào nhóm Zalo (ZaloGroupPost).

-- AlterTable
ALTER TABLE "ZaloCareCommand" ADD COLUMN "targetZaloUserId" TEXT;
ALTER TABLE "ZaloCareCommand" ADD COLUMN "imageUrl" TEXT;

-- CreateTable
CREATE TABLE "ZaloGroupPost" (
    "id" SERIAL NOT NULL,
    "groupId" TEXT NOT NULL,
    "groupName" TEXT,
    "courseId" INTEGER,
    "body" TEXT NOT NULL,
    "imageUrl" TEXT,
    "status" "ZaloCareCommandStatus" NOT NULL DEFAULT 'QUEUED',
    "idempotencyKey" TEXT NOT NULL,
    "createdById" INTEGER NOT NULL,
    "zaloMsgId" TEXT,
    "claimedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ZaloGroupPost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ZaloGroupPost_idempotencyKey_key" ON "ZaloGroupPost"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ZaloGroupPost_status_createdAt_idx" ON "ZaloGroupPost"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ZaloGroupPost_courseId_idx" ON "ZaloGroupPost"("courseId");

-- AddForeignKey
ALTER TABLE "ZaloGroupPost" ADD CONSTRAINT "ZaloGroupPost_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ZaloGroupPost" ADD CONSTRAINT "ZaloGroupPost_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Supabase GRANT compliance (theo AGENTS.md mục G)
GRANT ALL PRIVILEGES ON TABLE public."ZaloGroupPost" TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public."ZaloGroupPost" TO service_role;
GRANT SELECT ON TABLE public."ZaloGroupPost" TO anon;
GRANT USAGE, SELECT ON SEQUENCE public."ZaloGroupPost_id_seq" TO authenticated, service_role;

ALTER TABLE public."ZaloGroupPost" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ZaloGroupPost_authenticated_all" ON public."ZaloGroupPost"
  FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "ZaloGroupPost_anon_select" ON public."ZaloGroupPost"
  FOR SELECT TO anon USING (true);
