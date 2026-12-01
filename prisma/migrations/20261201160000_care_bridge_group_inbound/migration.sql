-- Care Bridge 1.2.0 (01/12/2026): tin nhắn học viên viết trong nhóm Zalo
-- lớp mà bridge theo dõi, bridge đẩy về website để trợ lý đọc và xử lý.
-- Bảng ZaloGroupInbound: chống trùng theo zaloMsgId, khớp học viên theo
-- lịch sử lệnh đã gửi; tin nhóm không tạo CrmRequest.

-- CreateTable
CREATE TABLE "ZaloGroupInbound" (
    "id" SERIAL NOT NULL,
    "groupId" TEXT NOT NULL,
    "groupName" TEXT,
    "zaloMsgId" TEXT NOT NULL,
    "senderZaloId" TEXT NOT NULL,
    "senderName" TEXT,
    "studentId" INTEGER,
    "courseId" INTEGER,
    "text" TEXT NOT NULL,
    "mentionsNick" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ZaloGroupInbound_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ZaloGroupInbound_zaloMsgId_key" ON "ZaloGroupInbound"("zaloMsgId");

-- CreateIndex
CREATE INDEX "ZaloGroupInbound_groupId_createdAt_idx" ON "ZaloGroupInbound"("groupId", "createdAt");

-- CreateIndex
CREATE INDEX "ZaloGroupInbound_studentId_idx" ON "ZaloGroupInbound"("studentId");

-- CreateIndex
CREATE INDEX "ZaloGroupInbound_courseId_idx" ON "ZaloGroupInbound"("courseId");

-- AddForeignKey
ALTER TABLE "ZaloGroupInbound" ADD CONSTRAINT "ZaloGroupInbound_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ZaloGroupInbound" ADD CONSTRAINT "ZaloGroupInbound_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Supabase GRANT compliance (theo AGENTS.md mục G)
GRANT ALL PRIVILEGES ON TABLE public."ZaloGroupInbound" TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public."ZaloGroupInbound" TO service_role;
GRANT SELECT ON TABLE public."ZaloGroupInbound" TO anon;
GRANT USAGE, SELECT ON SEQUENCE public."ZaloGroupInbound_id_seq" TO authenticated, service_role;

ALTER TABLE public."ZaloGroupInbound" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "ZaloGroupInbound_authenticated_all" ON public."ZaloGroupInbound"
  FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "ZaloGroupInbound_anon_select" ON public."ZaloGroupInbound"
  FOR SELECT TO anon USING (true);
