<template>
  <div class="ka-app">
    <!-- ==================== 1. TOP NAVIGATION BAR (kl-api Capsule Glider Style) ==================== -->
    <header class="ka-navbar">
      <div class="ka-brand">
        <button
          v-if="activeView === 'agent'"
          type="button"
          class="ka-mobile-menu-btn"
          title="对话记录"
          @click="toggleAgentSidebar"
        >
          <Icon icon="lucide:menu" width="18" height="18" />
        </button>

        <button type="button" class="ka-brand-home" @click="switchView('agent')">
          <span class="ka-dino-badge">
            <img src="/logo-badge.png" alt="aikunAI" />
          </span>
          <span class="ka-brand-title">aikunAI生图工作台</span>
          <span class="ka-mobile-nav-title">{{ mobileHeaderTitle }}</span>
        </button>

        <ProjectFolderPopover
          :folders="projectFolders"
          :active-project-id="activeProjectId"
          align="left"
          @select="switchProjectFolder"
          @create="createProjectFolder"
          @rename="renameProjectFolder"
          @delete="deleteProjectFolder"
        />
      </div>

      <!-- Center Capsule Switcher (Screenshot 2 Stadium Track + Spring Glider, No "工作台", No Counts) -->
      <nav class="ka-nav-center" aria-label="主工作区导航">
        <SegmentedTabs
          :model-value="activeView"
          :options="headerNavOptions"
          variant="capsule"
          aria-label="主工作区导航"
          @update:model-value="switchView($event)"
        />
      </nav>

      <!-- Right Utilities -->
      <div class="ka-nav-right">
        <button
          v-if="activeView === 'agent' && inspectorEntries.length"
          type="button"
          class="ka-mobile-inspector-btn"
          @click="agentInspectorOpen = !agentInspectorOpen"
        >
          <span class="ka-inspector-dot" :class="{ running: hasRunningInspectorJob }"></span>
          <span>执行台</span>
        </button>

        <button
          v-if="localCliEnabled"
          type="button"
          class="ka-nav-link"
          :title="runtimeMode === 'local' ? '本地智能体连接与一键复制 AI 配置文案' : '了解本机 CLI 联动与一键挂载 Skill'"
          @click="openAgentSetupModal(activeView === 'agent' && agentEngine !== 'api' ? agentEngine : 'all')"
        >
          <Icon icon="lucide:wand-sparkles" width="13.5" height="13.5" />
          <span>{{ runtimeMode === 'local' ? 'AI 配置' : '本地联动' }}</span>
        </button>

        <button
          type="button"
          class="ka-ghost-icon"
          :title="colorTheme === 'dark' ? '切换浅色主题' : '切换深色主题'"
          @click="toggleColorTheme"
        >
          <Icon :icon="colorTheme === 'dark' ? 'lucide:sun' : 'lucide:moon'" width="17" height="17" />
        </button>

        <button
          type="button"
          class="ka-keyring-pill"
          :class="{ unconfigured: !hasAnyReadyKey }"
          title="配置 API 密钥"
          @click="openSettings('connections')"
        >
          <span class="ka-status-dot"></span>
          <span class="ka-keyring-text-desktop">{{ !hasAnyReadyKey ? '配置密钥' : onlyPresetKeys ? `官方福利 (${readyGroupCount}组)` : (readyGroupCount > 1 ? `${readyGroupCount} 组密钥` : activeConnectionLabel) }}</span>
          <span class="ka-keyring-text-mobile">{{ !hasAnyReadyKey ? '配密钥' : onlyPresetKeys ? '福利通道' : (readyGroupCount > 1 ? `${readyGroupCount} 组` : '已就绪') }}</span>
        </button>
      </div>
    </header>

    <!-- ==================== 2. MAIN VIEWPORT ==================== -->
    <main class="ka-main">
      <Transition name="ka-page" mode="out-in">
        <!-- ---------- PAGE 1: IMAGE-STUDIO AGENT MULTIMODAL WORKSPACE ---------- -->
        <section
          v-if="activeView === 'agent'"
          key="agent"
          class="ka-agent-shell"
          :class="{
            'has-left-panel': agentSidebarOpen,
            'has-right-panel': agentInspectorOpen && inspectorEntries.length > 0,
          }"
        >
          <!-- Mobile Drawer Scrim Backdrops -->
          <div
            v-if="agentSidebarOpen"
            class="ka-mobile-scrim is-sidebar-scrim"
            aria-hidden="true"
            @click="toggleAgentSidebar"
          ></div>
          <div
            v-if="agentInspectorOpen && inspectorEntries.length > 0"
            class="ka-mobile-scrim is-inspector-scrim"
            aria-hidden="true"
            @click="agentInspectorOpen = false"
          ></div>

          <!-- Collapsible Left History Sidebar -->
          <aside class="ka-agent-sidebar" :class="{ collapsed: !agentSidebarOpen }" aria-label="历史对话侧栏">
            <div class="ka-sidebar-inner">
              <div class="ka-sidebar-head">
                <span class="ka-sidebar-title">对话记录</span>
                <div style="display: inline-flex; align-items: center; gap: 4px">
                  <button type="button" class="ka-icon-btn" title="新对话" @click="startNewAgentSession">
                    <Icon icon="lucide:plus" width="15" height="15" />
                  </button>
                  <button type="button" class="ka-icon-btn" title="收起侧栏" @click="toggleAgentSidebar">
                    <Icon icon="lucide:panel-left-close" width="15" height="15" />
                  </button>
                </div>
              </div>

              <div class="ka-sidebar-list">
                <div v-if="!agentSessions.length" class="ka-sidebar-empty">
                  暂无历史对话
                </div>

                <div
                  v-for="sess in agentSessions"
                  :key="sess.id"
                  class="ka-session-item"
                  :class="{ active: activeAgentSession?.id === sess.id }"
                  @click="openAgentSession(sess.id)"
                >
                  <span v-if="sess.status === 'running'" class="ka-status-dot" style="flex-shrink: 0"></span>
                  <span class="ka-session-title">{{ sess.title || '新对话' }}</span>
                  <button
                    type="button"
                    class="ka-session-del"
                    title="删除对话"
                    @click.stop="deleteAgentSession(sess.id)"
                  >
                    <Icon icon="lucide:trash-2" width="13" height="13" />
                  </button>
                </div>
              </div>
            </div>
          </aside>

          <!-- Right Main Chat Canvas -->
          <div class="ka-agent-main">
            <!-- Floating Sidebar Expand Trigger when Collapsed -->
            <div v-if="!agentSidebarOpen" class="ka-sidebar-float-trigger">
              <button type="button" class="ka-icon-btn" title="展开对话记录" @click="toggleAgentSidebar">
                <Icon icon="lucide:panel-left-open" width="16" height="16" />
              </button>
            </div>

            <!-- Floating Right Execution Inspector Trigger when Collapsed -->
            <div v-if="inspectorEntries.length && !agentInspectorOpen" class="ka-inspector-float-trigger">
              <button type="button" class="ka-inspector-open-pill" title="展开工具执行台" @click="agentInspectorOpen = true">
                <span class="ka-inspector-dot" :class="{ running: hasRunningInspectorJob }"></span>
                <span>执行台 ({{ inspectorEntries.length }})</span>
                <Icon icon="lucide:panel-right-open" width="14" height="14" />
              </button>
            </div>

            <div ref="agentScrollEl" class="ka-agent-scroll">
              <div class="ka-agent-column">
                <!-- Empty State (Vertically Centered) -->
                <div v-if="!activeAgentSession || !activeAgentSession.messages?.length" class="ka-agent-hero">
                  <img src="/logo-mark.png" alt="aikunAI Agent" class="ka-hero-avatar" />
                  <h1>{{ agentDisplayName(agentEngine) }}</h1>
                  <p>
                    {{
                      agentEngine === 'api'
                        ? heroDesc
                        : `已连接本机 ${agentDisplayName(agentEngine)}，原生支持联网、Skills、MCP 与本地创作联动。`
                    }}
                  </p>
                </div>

                <!-- Left / Right Conversation Stream -->
                <div v-else class="ka-chat-stream">
                  <template v-for="msg in activeAgentSession.messages" :key="msg.id">
                    <!-- User Message (Right-Aligned Soft Rounded Bubble) -->
                    <div v-if="msg.role === 'user'" class="ka-msg-row is-user">
                      <div v-if="msg.asset_ids?.length" class="ka-user-refs">
                        <template v-for="aid in msg.asset_ids" :key="aid">
                          <img
                            v-if="assetById(aid)"
                            :src="assetById(aid)?.url"
                            alt="参考图"
                            class="ka-user-ref-thumb"
                          />
                        </template>
                      </div>
                      <div class="ka-user-bubble">{{ msg.content }}</div>
                    </div>

                    <!-- Assistant Message (Left-Aligned aikunAI Agent Block) -->
                    <div v-else class="ka-msg-row is-assistant">
                      <div class="ka-agent-avatar">
                        <img src="/logo-mark.png" alt="aikunAI Agent" />
                      </div>

                      <div class="ka-agent-body">
                        <div class="ka-agent-meta">
                          <span class="ka-agent-name">{{ agentDisplayName(msg.engine) }}</span>
                          <span v-if="cleanMsgModelLabel(msg.model)" class="ka-msg-model">{{ cleanMsgModelLabel(msg.model) }}</span>
                          <span v-if="formatEffortShort(msg.reasoning_effort)" class="ka-pill">{{ formatEffortShort(msg.reasoning_effort) }}</span>
                          <span v-if="msg.stopped" class="ka-pill">已停止</span>
                        </div>

                        <!-- Collapsible Streaming Thinking Block -->
                        <div
                          v-if="msg.thinking || msg.has_reasoning || msg.reasoning_tokens > 0 || (msg.status === 'streaming' && !msg.content && !(msg.tool_calls?.length))"
                          class="ka-think-box"
                          :class="{ expanded: isThinkExpanded(msg), 'is-live': msg.status === 'streaming' && !msg.thinking_done }"
                        >
                          <button
                            type="button"
                            class="ka-think-toggle"
                            :style="{ cursor: msg.thinking ? 'pointer' : 'default' }"
                            @click="toggleThink(msg)"
                          >
                            <Icon
                              :icon="msg.status === 'streaming' && !msg.thinking_done ? 'lucide:loader-circle' : 'lucide:lightbulb'"
                              :class="{ spin: msg.status === 'streaming' && !msg.thinking_done }"
                              width="13"
                              height="13"
                            />
                            <span class="ka-think-toggle-label">
                              {{
                                msg.status === 'streaming' && !msg.thinking_done
                                  ? (extractActiveThinkingHeadline(msg.thinking)
                                      ? `正在思考：${extractActiveThinkingHeadline(msg.thinking)}`
                                      : '正在深度思考…')
                                  : '已深度思考'
                              }}
                            </span>
                            <span v-if="msg.thinking_seconds" class="ka-think-sec">{{ msg.thinking_seconds }}s</span>
                            <Icon
                              v-if="msg.thinking"
                              icon="lucide:chevron-right"
                              width="13"
                              height="13"
                              class="ka-think-chevron"
                            />
                          </button>

                          <div
                            v-if="msg.thinking && isThinkExpanded(msg)"
                            class="ka-think-content ka-md-prose"
                            v-html="renderThinkingHtml(msg.thinking, msg.status === 'streaming' && !msg.thinking_done)"
                          ></div>
                        </div>

                        <!-- Live Tool Call Traces (Click to Focus in Right Execution Panel) -->
                        <div v-if="msg.tool_calls?.length" class="ka-tool-list">
                          <button
                            v-for="(tc, tIdx) in msg.tool_calls"
                            :key="tIdx"
                            type="button"
                            class="ka-tool-pill clickable"
                            :class="{
                              running: tc.status === 'running',
                              awaiting: tc.status === 'awaiting_approval',
                              error: tc.status === 'error',
                            }"
                            title="在右侧执行台查看或审批"
                            @click="focusInspectorTool(msg.id, Number(tIdx))"
                          >
                            <Icon
                              :icon="
                                tc.status === 'awaiting_approval'
                                  ? 'lucide:shield-check'
                                  : tc.status === 'running'
                                    ? 'lucide:loader-circle'
                                    : tc.status === 'error'
                                      ? 'lucide:circle-x'
                                      : tc.name === 'web_search'
                                        ? 'lucide:globe'
                                        : tc.name === 'fetch_webpage'
                                          ? 'lucide:book-open'
                                          : tc.name === 'search_prompt_library'
                                            ? 'lucide:library'
                                            : 'lucide:wrench'
                              "
                              :class="{ spin: tc.status === 'running' }"
                              width="12"
                              height="12"
                            />
                            <span>{{ formatToolCallSummary(tc) }}</span>
                            <Icon icon="lucide:chevron-right" width="12" height="12" style="opacity: 0.6" />
                          </button>
                        </div>

                        <!-- Streamed Markdown Prose Content -->
                        <div
                          v-if="msg.content"
                          class="ka-msg-prose ka-md-prose"
                          :class="{ 'is-error': msg.is_error }"
                          @click="onProseClick"
                        >
                          <div class="ka-md-body" v-html="renderMarkdownHtml(msg.content, msg.status === 'streaming')"></div>
                          <span v-if="msg.status === 'streaming'" class="ka-stream-caret"></span>
                        </div>

                        <!-- Embedded Generation Result Cards -->
                        <div v-for="jref in (msg.jobs || [])" :key="jref.id" class="ka-plan-card">
                          <template v-if="agentJobsById[jref.id]">
                            <div class="ka-plan-head">
                              <strong style="font-size: 13.5px">
                                {{ agentJobsById[jref.id].media_type === 'video' ? '视频生成结果' : '图像生成结果' }}
                              </strong>
                              <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap">
                                <span v-if="agentJobsById[jref.id].connection_name" class="ka-pill">{{ agentJobsById[jref.id].connection_name }}</span>
                                <span class="ka-pill">{{ agentJobsById[jref.id].model }}</span>
                                <span v-if="jref.output_format || (agentJobsById[jref.id].output_format && agentJobsById[jref.id].output_format !== 'auto')" class="ka-pill">
                                  {{ String(jref.output_format || agentJobsById[jref.id].output_format).toUpperCase() }}
                                </span>
                                <span class="ka-pill">
                                  {{ agentJobsById[jref.id].media_type === 'video'
                                    ? `${agentJobsById[jref.id].resolution || '720p'} / ${agentJobsById[jref.id].aspect_ratio || '16:9'}`
                                    : (agentJobsById[jref.id].image_size || agentJobsById[jref.id].size || '自适应') }}
                                </span>
                                <span
                                  class="ka-pill"
                                  :class="{
                                    ok: agentJobsById[jref.id].status === 'completed',
                                    err: agentJobsById[jref.id].status === 'failed',
                                  }"
                                >
                                  {{ statusLabel(agentJobsById[jref.id].status) }}
                                </span>
                              </div>
                            </div>

                            <div
                              v-if="agentJobsById[jref.id].media_type === 'video' && ['queued', 'running'].includes(agentJobsById[jref.id].status)"
                              class="ka-plan-loading"
                            >
                              <div style="display: inline-flex; align-items: center; gap: 8px">
                                <Icon icon="lucide:loader-circle" class="spin" width="16" height="16" />
                                <span>
                                  正在渲染 {{ agentJobsById[jref.id].model }}
                                  <template v-if="extractJobProgressPercent(agentJobsById[jref.id]) > 0">
                                    ({{ extractJobProgressPercent(agentJobsById[jref.id]) }}%)
                                  </template>
                                  …
                                </span>
                              </div>
                              <div class="ka-shimmer-track" style="max-width: 240px">
                                <div
                                  v-if="extractJobProgressPercent(agentJobsById[jref.id]) > 0"
                                  class="ka-progress-fill"
                                  :style="{ width: `${Math.max(5, extractJobProgressPercent(agentJobsById[jref.id]))}%` }"
                                ></div>
                                <div v-else class="ka-shimmer-bar"></div>
                              </div>
                            </div>

                            <div
                              v-else-if="agentJobsById[jref.id].status === 'failed' && !(agentJobsById[jref.id].result?.images?.length)"
                              class="ka-plan-error"
                            >
                              <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px">
                                <strong style="font-size: 12.5px; color: var(--st-text)">{{ parseFriendlyJobError(agentJobsById[jref.id].error).title }}</strong>
                                <span style="font-size: 12px; color: var(--st-text-2); word-break: break-word">{{ parseFriendlyJobError(agentJobsById[jref.id].error).summary }}</span>
                              </div>
                              <div style="display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; flex-wrap: wrap">
                                <button
                                  v-if="agentJobsById[jref.id].remote_task_id"
                                  type="button"
                                  class="ka-btn sm primary"
                                  :disabled="rerunningInspectorJob"
                                  @click="resumeFailedAgentVideoJob(jref, agentJobsById[jref.id])"
                                >
                                  <Icon :icon="rerunningInspectorJob ? 'lucide:loader-circle' : 'lucide:cloud-download'" :class="{ spin: rerunningInspectorJob }" width="12" height="12" />续取成片
                                </button>
                                <button
                                  v-if="jref.prompt"
                                  type="button"
                                  class="ka-btn sm"
                                  @click="retryFailedAgentJob(jref)"
                                >
                                  <Icon icon="lucide:refresh-cw" width="12" height="12" />带入工作台重试
                                </button>
                              </div>
                            </div>

                            <div v-else-if="agentJobsById[jref.id].result?.videos?.length" class="ka-plan-shot is-video">
                              <video
                                :src="agentJobsById[jref.id].result.videos[0].url"
                                controls
                                autoplay
                                loop
                                muted
                                playsinline
                              ></video>
                            </div>

                            <div
                              v-else-if="(agentJobsById[jref.id].result?.images?.length) || ['queued', 'running'].includes(agentJobsById[jref.id].status)"
                              class="ka-plan-grid"
                              :class="{ single: Math.max(agentJobsById[jref.id].result?.images?.length || 0, Number(agentJobsById[jref.id].count) || 1) === 1 }"
                            >
                              <div
                                v-for="img in (agentJobsById[jref.id].result?.images || [])"
                                :key="img.id || img.index"
                                class="ka-plan-shot"
                                style="position: relative; overflow: hidden"
                                @click="openGeneratedImage(img)"
                              >
                                <div v-if="!isImgLoaded(img.url)" class="ka-img-shimmer" aria-hidden="true"></div>
                                <img
                                  :src="img.url"
                                  alt=""
                                  class="ka-progressive-img"
                                  :class="{ 'is-loaded': isImgLoaded(img.url) }"
                                  @load="markImgLoaded(img.url)"
                                  @error="markImgLoaded(img.url)"
                                />
                              </div>
                              <div
                                v-for="rem in (['queued', 'running'].includes(agentJobsById[jref.id].status) ? Math.max(0, (Number(agentJobsById[jref.id].count) || 1) - (agentJobsById[jref.id].result?.images?.length || 0)) : 0)"
                                :key="`ag-skel-${rem}`"
                                class="ka-batch-skeleton-card"
                                style="aspect-ratio: 1 / 1; min-height: 180px"
                              >
                                <div class="ka-img-shimmer" aria-hidden="true"></div>
                                <div class="ka-skeleton-center">
                                  <div class="ka-skeleton-ring">
                                    <Icon icon="lucide:loader-circle" class="spin" width="16" height="16" />
                                  </div>
                                  <strong class="ka-skeleton-title">
                                    正在渲染 {{ (jref.output_format || '').toUpperCase() || agentJobsById[jref.id].model }}
                                  </strong>
                                </div>
                              </div>
                            </div>

                            <div v-if="agentJobsById[jref.id].status === 'completed'" class="ka-plan-actions">
                              <template v-if="agentJobsById[jref.id].result?.images?.length">
                                <button type="button" class="ka-btn sm" @click="sendJobToImage(agentJobsById[jref.id])">
                                  <Icon icon="lucide:pencil" width="13" height="13" />精修改图
                                </button>
                                <button v-if="videoEnabled" type="button" class="ka-btn sm" @click="sendJobToVideo(agentJobsById[jref.id])">
                                  <Icon icon="lucide:video" width="13" height="13" />一键转视频
                                </button>
                                <a
                                  :href="downloadHref(agentJobsById[jref.id].result.images[0].url)"
                                  download
                                  class="ka-btn sm primary"
                                  style="margin-left: auto"
                                  @click.prevent.stop="downloadMediaFile(agentJobsById[jref.id].result.images[0].url, agentJobsById[jref.id].result.images[0].output || `klong-image-${jref.id}.png`)"
                                >
                                  <Icon icon="lucide:download" width="13" height="13" />下载原图
                                </a>
                              </template>
                              <template v-else-if="agentJobsById[jref.id].result?.videos?.length">
                                <a
                                  :href="downloadHref(agentJobsById[jref.id].result.videos[0].url)"
                                  download
                                  class="ka-btn sm primary"
                                  @click.prevent.stop="downloadMediaFile(agentJobsById[jref.id].result.videos[0].url, agentJobsById[jref.id].result.videos[0].output || `klong-video-${jref.id}.mp4`)"
                                >
                                  <Icon icon="lucide:download" width="13" height="13" />下载视频
                                </a>
                              </template>
                            </div>
                          </template>
                        </div>
                      </div>
                    </div>
                  </template>
                </div>
              </div>
            </div>

            <!-- Floating Bottom Composer Card (+ 新对话 & Stop Button Inside) -->
            <div class="ka-composer-dock">
              <input
                ref="agentFileInput"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                style="display: none"
                @change="onAgentFilePick"
              />
              <div
                class="ka-composer-card"
                :class="{ 'is-dragover': agentDragOver }"
                @dragover.prevent="agentDragOver = true"
                @dragleave="agentDragOver = false"
                @drop.prevent="onAgentDrop"
              >
                <!-- Quick Asset Reference Strip (+ Direct Local Upload Tile) -->
                <div v-if="agentAssetPickerOpen" class="ka-composer-asset-strip">
                  <button
                    type="button"
                    class="ka-ref-dash"
                    style="width: 46px; height: 46px; flex-shrink: 0; font-size: 10.5px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px"
                    title="从本地相册或电脑上传图片"
                    @click="agentFileInput?.click()"
                  >
                    <Icon icon="lucide:upload" width="14" height="14" />
                    <span>上传</span>
                  </button>
                  <div
                    v-for="img in boardImageAssets.slice(0, 10)"
                    :key="img.id"
                    role="button"
                    tabindex="0"
                    class="ka-ref-tile ka-picker-tile"
                    style="width: 46px; height: 46px; flex-shrink: 0"
                    :title="img.name"
                    @click="attachAgentAsset(img)"
                    @keydown.enter.prevent="attachAgentAsset(img)"
                  >
                    <img :src="img.url" :alt="img.name" />
                    <button
                      type="button"
                      class="ka-ref-del"
                      title="删除此引用图片"
                      aria-label="删除此引用图片"
                      @click.stop="deleteQuickReferenceAsset(img)"
                    >
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </div>
                </div>

                <div class="ka-composer-top">
                  <button
                    type="button"
                    class="ka-ref-dash"
                    :disabled="uploadingAgentImage"
                    :title="boardImageAssets.length ? '上传本地图片或引用近期作品' : '上传或粘贴参考图'"
                    @click="onAgentRefClick"
                  >
                    <Icon :icon="uploadingAgentImage ? 'lucide:loader-circle' : 'lucide:image-plus'" :class="{ spin: uploadingAgentImage }" width="18" height="18" />
                  </button>

                  <div v-for="a in agentAttachedAssets" :key="a.id" class="ka-ref-tile">
                    <img :src="a.url" :alt="a.name" />
                    <button type="button" class="ka-ref-del" @click="removeAgentAsset(a.id)">
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </div>

                  <textarea
                    ref="agentInputEl"
                    v-model="agentDraft"
                    class="ka-composer-input"
                    placeholder="直接提问、粘贴/拖入图片识图，或描述要生成的画面与镜头意图…"
                    @input="resizeAgentComposer"
                    @keydown="onAgentKeydown"
                  ></textarea>
                </div>

                <div class="ka-composer-bottom">
                  <div class="ka-composer-pills">
                    <CustomSelect
                      :model-value="agentEngine"
                      :options="agentEngineSelectOptions"
                      variant="pill"
                      :searchable="false"
                      :min-menu-width="242"
                      @update:model-value="onPickAgentEngine(String($event))"
                    />

                    <CustomSelect
                      v-if="agentEngine === 'api'"
                      :model-value="resolveScopedModelValue(agentConnectionId, agentModel, agentModelSelectOptions)"
                      :options="agentModelSelectOptions"
                      variant="pill"
                      :unconfigured="!hasAnyReadyKey && !agentModelSelectOptions.length"
                      :placeholder="!hasAnyReadyKey && !agentModelSelectOptions.length ? '配置密钥' : '选择对话模型'"
                      search-placeholder="搜索对话模型或分组…"
                      empty-text="当前密钥下暂无对话模型"
                      show-empty-action
                      empty-action-label="添加密钥"
                      allow-custom
                      :min-menu-width="276"
                      @update:model-value="onPickScopedAgentModel($event)"
                      @intercept="openSettings('connections')"
                      @empty-action="openSettings('connections'); startNewConnection()"
                    />
                    <CustomSelect
                      v-else
                      :model-value="cliAgentModel"
                      :options="cliModelSelectOptions"
                      variant="pill"
                      placeholder="选择模型"
                      search-placeholder="搜索或直接输入模型 ID…"
                      empty-text="输入自定义模型名称回车即可使用"
                      allow-custom
                      :searchable="true"
                      :min-menu-width="248"
                      @update:model-value="onPickCliAgentModel(String($event))"
                    />

                    <CustomSelect
                      :model-value="agentReasoningEffort"
                      :options="reasoningEffortSelectOptions"
                      variant="pill"
                      icon="lucide:brain"
                      :searchable="false"
                      :min-menu-width="206"
                      @update:model-value="onPickReasoningEffort(String($event))"
                    />

                    <button
                      type="button"
                      class="ka-composer-pill-btn"
                      :class="{ 'is-auto-mode': agentApprovalMode === 'auto' }"
                      :title="
                        runtimeMode === 'local' && agentEngine !== 'api'
                          ? (agentApprovalMode === 'manual'
                              ? '当前：本机 CLI 默认受控模式（点击切换为自动执行并允许在作品目录内直接写入）'
                              : '当前：本机 CLI 自动执行模式（拥有本地脚本执行与作品目录写入权限，点击切回受控模式）')
                          : (agentApprovalMode === 'manual'
                              ? '当前：调用模型前滑出右侧面板选模型与参数（点击切换自动执行）'
                              : '当前：免询问直接调用工具（点击切换手动审批）')
                      "
                      @click="toggleAgentApprovalMode"
                    >
                      <Icon :icon="agentApprovalMode === 'manual' ? 'lucide:shield-check' : 'lucide:zap'" width="13" height="13" />
                      <span>{{ agentApprovalMode === 'manual' ? '手动审批' : '自动执行' }}</span>
                    </button>

                    <button
                      type="button"
                      class="ka-composer-icon-pill"
                      title="开启新对话"
                      aria-label="开启新对话"
                      @click="startNewAgentSession"
                    >
                      <Icon icon="lucide:plus" width="15" height="15" />
                    </button>
                  </div>

                  <button
                    v-if="isAgentRunning"
                    type="button"
                    class="ka-send-btn is-stop"
                    title="停止生成"
                    @click="stopAgentTurn"
                  >
                    <Icon icon="lucide:square" width="13" height="13" />
                  </button>
                  <button
                    v-else
                    type="button"
                    class="ka-send-btn"
                    :disabled="!agentDraft.trim()"
                    title="发送 (Enter)"
                    @click="submitAgentTurn"
                  >
                    <Icon icon="lucide:arrow-up" width="16" height="16" />
                  </button>
                </div>
              </div>
              <div v-if="runtimeMode === 'local' && agentEngine !== 'api'" class="ka-cli-priv-hint">
                <Icon icon="lucide:shield-alert" width="12.5" height="12.5" style="flex-shrink: 0" />
                <span>本机 CLI 高权限模式：当前直连本地终端环境（工作目录已隔离至作品输出夹，仅限 127.0.0.1 本机自用，切勿公网暴露）</span>
              </div>
            </div>
          </div>

          <!-- Right High-End Tool Execution & Live Stage Panel -->
          <AgentInspector
            :open="agentInspectorOpen && inspectorEntries.length > 0"
            :entries="inspectorEntries"
            :selected-index="agentInspectorIndex"
            :jobs-by-id="agentJobsById"
            :image-model-options="imageModelSelectOptions"
            :video-model-options="videoModelSelectOptions"
            :approval-mode="agentApprovalMode"
            :approving="approvingToolCall"
            :rerunning="rerunningInspectorJob"
            :download-url-fn="downloadHref"
            @close="agentInspectorOpen = false"
            @select="agentInspectorIndex = $event"
            @copy="copyPrompt($event)"
            @toggle-approval-mode="toggleAgentApprovalMode"
            @approve-tool="handleApproveToolCall($event)"
            @rerun="rerunInspectorEntry($event)"
            @open-workbench="openInspectorInWorkbench($event)"
            @preview-image="openGeneratedImage($event)"
            @edit-image="sendJobToImage($event)"
            @to-video="sendJobToVideo($event)"
            @download-media="downloadMediaFile($event.url, $event.name)"
          />
        </section>

        <!-- ---------- PAGE 2: 图片 (12 种画幅比例 + 自定义下拉) ---------- -->
        <section
          v-else-if="activeView === 'create'"
          key="create"
          class="ka-workbench"
          :class="`mobile-pane-${mobileStudioPane}`"
        >
          <div class="ka-mobile-studio-bar">
            <SegmentedTabs
              v-model="mobileStudioPane"
              :options="imageMobilePaneOptions"
              variant="capsule"
              size="sm"
              block
              aria-label="生图视图切换"
            />
          </div>

          <aside class="ka-control-card" aria-label="生图控制栏">
            <div class="ka-field">
              <div class="ka-label">
                <span>画面提示词</span>
                <div style="display: inline-flex; align-items: center; gap: 10px">
                  <button
                    type="button"
                    class="ka-link"
                    title="输入 @ 或点击此处选择/上传参考图并插入 @图1、@图2"
                    @click="imageMentionEl?.openMenuAtCursor()"
                  >
                    @ 引用参考图
                  </button>
                  <button v-if="promptGalleryEnabled" type="button" class="ka-link" @click="switchView('prompts')">提示词集 ↗</button>
                </div>
              </div>
              <PromptMentionPopover
                ref="imageMentionEl"
                v-model="form.prompt"
                :items="imageMentionItems"
                :image-count="inputImages.length"
                :can-upload-image="inputImages.length < MAX_INPUT_IMAGES"
                :can-pick-gallery-image="inputImages.length < MAX_INPUT_IMAGES && allImageAssets.length > 0"
                placeholder="描述画面主体、构图、光线与材质；输入 @ 可直接关联 @图1 / @图2… (Cmd/Ctrl + Enter 生成)"
                @submit="!isImageSubmitLocked && (form.prompt.trim() || inputImages.length) && createJob()"
                @request-upload-image="onImageMentionRequestUpload"
                @request-pick-gallery-image="onImageMentionRequestGallery"
                @highlight-asset="pulseHighlightAsset"
              />
            </div>

            <div class="ka-field">
              <div class="ka-label">
                <span>参考图片</span>
                <div style="display: inline-flex; align-items: center; gap: 10px">
                  <button
                    type="button"
                    class="ka-link"
                    title="打开内置轻量微画布：支持跨文件夹拼贴摆位、运镜箭头与局部涂抹重绘蒙版"
                    @click="openCanvasComposerFromImage"
                  >
                    画布构图
                  </button>
                  <button
                    v-if="allImageAssets.length"
                    type="button"
                    class="ka-link"
                    @click="imageAssetPickerOpen = !imageAssetPickerOpen"
                  >
                    {{ imageAssetPickerOpen ? '收起选图' : '作品选图' }}
                  </button>
                  <button
                    v-if="inputImages.length"
                    type="button"
                    class="ka-link"
                    style="color: var(--st-text-3)"
                    @click="clearInputImages"
                  >
                    清空
                  </button>
                  <small style="font-weight: 400; color: var(--st-text-3)">{{ inputImages.length ? `${inputImages.length}/16 (可拖拽调序)` : '可选' }}</small>
                </div>
              </div>
              <input ref="imageFileInput" type="file" accept="image/png,image/jpeg,image/webp" multiple style="display: none" @change="onImageFilePick" />
              <div
                class="ka-ref-grid"
                @dragover.prevent
                @drop.prevent="onImageDrop"
              >
                <div
                  v-for="(img, idx) in inputImages"
                  :key="img.id"
                  class="ka-ref-tile is-ordered"
                  :class="{
                    'is-highlighted': highlightedAssetKey === img.id,
                    'is-drop-target': dragSortOverKey === `img:${idx}`,
                  }"
                  :title="`第 ${idx + 1} 张参考图：${img.name || `图${idx + 1}`}（拖拽或点击底部箭头可调整上传顺序）`"
                  draggable="true"
                  @dragstart="onRefTileDragStart('image', idx, $event)"
                  @dragover.prevent="onRefTileDragOver('image', idx)"
                  @dragleave="onRefTileDragLeave('image', idx)"
                  @drop.stop.prevent="onRefTileDrop('image', idx)"
                  @dragend="onRefTileDragEnd"
                >
                  <img :src="img.previewUrl" alt="" />
                  <button
                    type="button"
                    class="ka-ref-idx-badge"
                    :title="`点击在提示词插入 @图${idx + 1}`"
                    @click.stop="insertImageMentionTag(idx + 1)"
                  >
                    @图{{ idx + 1 }}
                  </button>
                  <button type="button" class="ka-ref-del" title="移除此参考图" @click.stop="removeInputImage(img.id)">
                    <Icon icon="lucide:x" width="10" height="10" />
                  </button>
                  <div v-if="inputImages.length > 1" class="ka-ref-order-bar">
                    <button
                      type="button"
                      class="ka-ref-move-btn"
                      :disabled="idx === 0"
                      title="向前移动顺位"
                      @click.stop="moveInputImageOrder(idx, -1)"
                    >
                      <Icon icon="lucide:arrow-left" width="10" height="10" />
                    </button>
                    <button
                      type="button"
                      class="ka-ref-move-btn"
                      :disabled="idx === inputImages.length - 1"
                      title="向后移动顺位"
                      @click.stop="moveInputImageOrder(idx, 1)"
                    >
                      <Icon icon="lucide:arrow-right" width="10" height="10" />
                    </button>
                  </div>
                </div>
                <button v-if="inputImages.length < MAX_INPUT_IMAGES" type="button" class="ka-ref-dash is-ordered" title="上传或拖入参考图" @click="imageFileInput?.click()">
                  <Icon icon="lucide:plus" width="17" height="17" />
                </button>
              </div>
              <div v-if="imageAssetPickerOpen && allImageAssets.length" style="padding: 8px; background: var(--st-inset); border-radius: 10px; display: flex; flex-direction: column; gap: 7px">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap">
                  <div class="ka-picker-scope-bar">
                    <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'current' }" @click="refPickerScope = 'current'">当前文件夹</button>
                    <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'starred' }" @click="refPickerScope = 'starred'">星标常用</button>
                    <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'all' }" @click="refPickerScope = 'all'">全部文件夹</button>
                  </div>
                  <small style="font-size: 11px; color: var(--st-text-3)">点选追加参考</small>
                </div>
                <div v-if="scopedPickerImages.length" class="ka-ref-grid">
                  <div
                    v-for="img in scopedPickerImages.slice(0, 16)"
                    :key="img.id"
                    role="button"
                    tabindex="0"
                    class="ka-ref-tile ka-picker-tile"
                    style="width: 46px; height: 46px"
                    :title="`追加「${img.name}」为参考图`"
                    @click="sendAssetToImage(img, { append: true, syncPrompt: false, keepPicker: true })"
                    @keydown.enter.prevent="sendAssetToImage(img, { append: true, syncPrompt: false, keepPicker: true })"
                  >
                    <img :src="img.url" alt="" />
                    <button
                      type="button"
                      class="ka-ref-del"
                      title="删除此引用图片"
                      aria-label="删除此引用图片"
                      @click.stop="deleteQuickReferenceAsset(img)"
                    >
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </div>
                </div>
                <div v-else style="font-size: 11.5px; color: var(--st-text-3); padding: 4px 2px">
                  {{ refPickerScope === 'starred' ? '暂无星标图片，可在作品右上角点星标跨夹收藏' : '当前文件夹暂无图片，可切换至「全部文件夹」跨夹选用' }}
                </div>
              </div>
            </div>

            <div
              v-if="isGptImageModel(form.model) && inputImages.length && !['gif', 'svg'].includes(form.output_format)"
              class="ka-field"
            >
              <div class="ka-label">
                <span>蒙版局部重绘 (Mask)</span>
                <small style="font-weight: 400; color: var(--st-text-3)">透明区域为重绘区，可选</small>
              </div>
              <input ref="maskFileInput" type="file" accept="image/png,image/webp" style="display: none" @change="onMaskFilePick" />
              <div class="ka-ref-grid">
                <div v-if="maskPreviewUrl" class="ka-ref-tile">
                  <img :src="maskPreviewUrl" alt="蒙版" />
                  <button type="button" class="ka-ref-del" @click="clearMaskImage">
                    <Icon icon="lucide:x" width="10" height="10" />
                  </button>
                </div>
                <button v-else type="button" class="ka-ref-dash" title="上传透明 PNG 蒙版图" @click="maskFileInput?.click()">
                  <Icon icon="lucide:plus" width="16" height="16" />
                </button>
              </div>
            </div>

            <div class="ka-field">
              <div class="ka-label"><span>模型</span></div>
              <CustomSelect
                :model-value="resolveScopedModelValue(form.connection_id, form.model, imageModelSelectOptions)"
                :options="imageModelSelectOptions"
                variant="field"
                :unconfigured="!hasAnyReadyKey && !imageModelSelectOptions.length"
                :placeholder="!hasAnyReadyKey && !imageModelSelectOptions.length ? '请先配置密钥' : '选择图像模型'"
                search-placeholder="搜索图像模型或分组…"
                empty-text="当前密钥下暂无图像模型"
                show-empty-action
                empty-action-label="添加密钥"
                allow-custom
                :min-menu-width="368"
                @update:model-value="onPickScopedImageModel($event)"
                @intercept="openSettings('connections')"
                @empty-action="openSettings('connections'); startNewConnection()"
              />
            </div>

            <div class="ka-field">
              <div class="ka-label">
                <span>画面比例</span>
                <button
                  type="button"
                  class="ka-link"
                  :style="{ color: activeImageRatio === 'auto' ? 'var(--st-text)' : undefined }"
                  @click="applyQuickRatio('auto')"
                >
                  {{ activeImageRatio === 'auto' ? '当前：自适应' : '设为自适应' }}
                </button>
              </div>
              <div class="ka-ratio-grid cols-4">
                <button
                  v-for="r in officialImageRatios"
                  :key="r"
                  type="button"
                  class="ka-ratio-tile"
                  :class="{ active: activeImageRatio === r }"
                  @click="applyQuickRatio(r)"
                >
                  <span class="ka-ratio-shape" :style="ratioShapeStyle(r)"></span>
                  <span>{{ r }}</span>
                </button>
              </div>
            </div>

            <div class="ka-field">
              <div class="ka-label"><span>清晰度规格</span></div>
              <SegmentedTabs
                :model-value="activeImageResolution"
                :options="imageResolutionTabOptions"
                variant="capsule"
                size="sm"
                block
                aria-label="清晰度规格"
                @update:model-value="applyQuickResolution($event)"
              />
            </div>

            <div v-if="isExactImageModel(form.model)" class="ka-field">
              <div class="ka-label">
                <span>精确像素尺寸</span>
                <small style="font-weight: 400; color: var(--st-text-3)">宽x高</small>
              </div>
              <input v-model="form.size" class="ka-input" placeholder="例如 1920x1080" />
            </div>

            <div class="ka-field-row">
              <div class="ka-field" style="flex: 1; min-width: 0">
                <div class="ka-label"><span>生成张数</span></div>
                <SegmentedTabs
                  v-model="form.count"
                  :options="imageCountTabOptions"
                  variant="capsule"
                  size="sm"
                  block
                  aria-label="生成张数"
                />
              </div>
            </div>

            <div v-if="form.count > 1" class="ka-field">
              <div class="ka-label">
                <span>并发策略</span>
                <small style="font-weight: 400; color: var(--st-text-3)">
                  {{ isImageOnPreset ? '体验通道限 1 并发（自有密钥支持 16 并发）' : `实际并发 ${resolveConcurrencyChoice(form.model, form.count, concurrencyMode)}` }}
                </small>
              </div>
              <SegmentedTabs
                :model-value="isImageOnPreset ? '1' : concurrencyMode"
                :options="concurrencyModeOptions"
                variant="capsule"
                size="sm"
                block
                aria-label="并发策略"
                @update:model-value="!isImageOnPreset && (concurrencyMode = String($event))"
              />
            </div>

            <div class="ka-field-row">
              <div class="ka-field" style="flex: 1; min-width: 0">
                <div class="ka-label"><span>输出格式</span></div>
                <CustomSelect
                  v-model="form.output_format"
                  :options="outputFormatOptions"
                  variant="field"
                  :searchable="false"
                  :min-menu-width="150"
                />
              </div>

              <div v-if="supportedQualities.length" class="ka-field" style="flex: 1; min-width: 0">
                <div class="ka-label"><span>质量档位</span></div>
                <CustomSelect
                  v-model="form.quality"
                  :options="qualitySelectOptions"
                  variant="field"
                  :searchable="false"
                  :min-menu-width="150"
                />
              </div>
            </div>

            <div v-if="form.output_format === 'gif'" class="ka-field" style="padding: 11px 12px; border-radius: 13px; background: var(--st-inset); border: 1px solid var(--st-border); gap: 9px">
              <div class="ka-label">
                <span>GIF 动图参数</span>
                <button
                  type="button"
                  class="ka-link"
                  :style="{ color: form.gif_only ? 'var(--st-ok)' : 'var(--st-text-3)' }"
                  @click="form.gif_only = !form.gif_only"
                >
                  {{ form.gif_only ? '已开启：仅保留 GIF 动图' : '同时返回静态帧' }}
                </button>
              </div>
              <div class="ka-field-row" style="gap: 8px">
                <div class="ka-field" style="flex: 1; min-width: 0">
                  <div class="ka-label"><small style="color: var(--st-text-3)">总帧数 (建议 2-64)</small></div>
                  <input v-model="form.frame_count" type="number" min="2" max="64" class="ka-input" placeholder="例如 20" />
                </div>
                <div class="ka-field" style="flex: 1; min-width: 0">
                  <div class="ka-label"><small style="color: var(--st-text-3)">单帧间隔 ms (20-2000)</small></div>
                  <input v-model="form.frame_duration_ms" type="number" min="20" max="2000" step="10" class="ka-input" placeholder="例如 200" />
                </div>
              </div>
            </div>

            <div class="ka-field">
              <div class="ka-label">
                <span>响应交付方式</span>
                <span class="ka-pill">跟随上游返回</span>
              </div>
              <small style="color: var(--st-text-3); font-size: 11.5px">
                上游返回图片地址时，由浏览器在本地拉取并转存；返回 Base64 时直接保存。
              </small>
            </div>

            <button
              type="button"
              class="ka-btn primary ka-submit-cta"
              :disabled="isImageSubmitLocked || (!form.prompt.trim() && !inputImages.length)"
              :title="imageCostEstimate.tooltip || undefined"
              @click="createJob"
            >
              <Icon v-if="isImageSubmitLocked" icon="lucide:loader-circle" class="spin" width="15" height="15" />
              <span>
                {{
                  submitting
                    ? '正在提交任务…'
                    : isImageSubmitLocked
                      ? '体验通道运行中（限1并发，换自有密钥可并行）'
                      : (imageCostEstimate.ctaSuffix ? `立即生成（${imageCostEstimate.ctaSuffix}）` : '立即生成')
                }}
              </span>
            </button>

          </aside>

          <!-- Right Stage Card -->
          <div class="ka-stage-card">
            <header class="ka-stage-head">
              <div style="display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap">
                <template v-if="job">
                  <strong style="max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                    {{ deriveSmartJobTitle(job.prompt, job.name, 'image') }}
                  </strong>
                  <span class="ka-pill">{{ stageBatchImageCount || job.count || 1 }} 张画作</span>
                  <span v-if="job.connection_name" class="ka-pill">{{ job.connection_name }}</span>
                  <span class="ka-pill">{{ job.model }}</span>
                  <span v-if="jobStageSizeLabel" class="ka-pill">{{ jobStageSizeLabel }}</span>
                  <span v-if="job.reference_count || job.references?.length" class="ka-pill">{{ job.reference_count || job.references?.length }}图参考</span>
                  <span v-if="elapsed" class="ka-pill">{{ elapsed }}s</span>
                  <span v-if="['queued', 'running'].includes(job.status)" class="ka-pill">生成中</span>
                  <span v-else-if="stageBatchImageCount > 0 && !visibleBatchFailures.length" class="ka-pill ok">已完成</span>
                  <span v-else-if="stageBatchImageCount > 0 && visibleBatchFailures.length" class="ka-pill">
                    完成 {{ stageBatchImageCount }} 张 / {{ visibleBatchFailures.length }} 张待处理
                  </span>
                </template>
                <template v-else>
                  <strong>画作舞台</strong>
                  <span style="color: var(--st-text-3)">{{ stageFeedImages.length ? `待归档 ${stageFeedImages.length} 张` : '暂无待归档作品' }}</span>
                </template>
              </div>

              <div style="display: flex; align-items: center; gap: 8px">
                <button
                  v-if="isImageJobRunning"
                  type="button"
                  class="ka-btn sm"
                  :disabled="stoppingImageJob"
                  title="立即中断本次生图"
                  @click="stopImageJob"
                >
                  <Icon :icon="stoppingImageJob ? 'lucide:loader-circle' : 'lucide:square'" :class="{ spin: stoppingImageJob }" width="12" height="12" />
                  <span>{{ stoppingImageJob ? '停止中…' : '停止' }}</span>
                </button>
                <StageHistoryPopover
                  :items="imageHistoryItems"
                  :active-id="job?.id || ''"
                  media-type="image"
                  wall-label="本文件夹作品墙"
                  panel-title="当前文件夹记录"
                  @select="onPickImageHistory"
                  @refill="refillFromImageHistory"
                  @delete="deleteHistoryJobItem"
                  @delete-many="deleteHistoryJobIds"
                />
                <button v-if="job" type="button" class="ka-btn sm" @click="job = null">返回作品流</button>
              </div>
            </header>

            <div v-if="runningImageJobs.length > 0" class="ka-parallel-strip">
              <div class="ka-parallel-strip-left">
                <span class="ka-parallel-badge">
                  <Icon icon="lucide:loader-circle" class="spin" width="12.5" height="12.5" />
                  <span>后台并行 ({{ runningImageJobs.length }})</span>
                </span>
                <button
                  v-for="rj in runningImageJobs"
                  :key="rj.id"
                  type="button"
                  class="ka-parallel-pill"
                  :class="{ active: job?.id === rj.id }"
                  :title="rj.prompt || rj.model"
                  @click="focusRunningImageJob(rj)"
                >
                  <strong>{{ rj.model }}</strong>
                  <span>{{ (rj.result?.images?.length || 0) }}/{{ rj.count || 1 }}张</span>
                </button>
              </div>
              <small v-if="!isImageOnPreset" class="ka-parallel-hint">左侧可随时切换其他模型继续并行生成</small>
              <small v-else class="ka-parallel-hint">体验通道限 1 并发，切换自有密钥可多模型并行</small>
            </div>

            <div class="ka-stage-body">
              <template v-if="job">
                <!-- Whole-batch failure (0 images & not running) -->
                <div
                  v-if="stageBatchImageCount === 0 && !['queued', 'running'].includes(job.status) && visibleBatchFailures.length"
                  class="ka-stage-error-wrap"
                >
                  <div class="ka-stage-error-card">
                    <button
                      type="button"
                      class="ka-slot-err-close"
                      title="关闭报错提示"
                      @click="dismissAllCurrentJobErrors"
                    >
                      <Icon icon="lucide:x" width="14" height="14" />
                    </button>
                    <div class="ka-stage-err-badge">
                      <Icon icon="lucide:triangle-alert" width="18" height="18" />
                    </div>
                    <strong class="ka-stage-err-title">{{ parseFriendlyJobError(visibleBatchFailures[0].error).title }}</strong>
                    <p class="ka-stage-err-desc">{{ parseFriendlyJobError(visibleBatchFailures[0].error).summary }}</p>
                    <details v-if="parseFriendlyJobError(visibleBatchFailures[0].error).hasExtraRaw" class="ka-err-raw-details">
                      <summary>查看接口原始详情</summary>
                      <pre>{{ visibleBatchFailures[0].error }}</pre>
                    </details>
                    <div class="ka-stage-err-actions">
                      <button type="button" class="ka-btn sm primary" :disabled="isImageSubmitLocked" @click="createJob">
                        <Icon icon="lucide:rotate-ccw" width="13" height="13" />
                        <span>重新生成</span>
                      </button>
                      <button type="button" class="ka-btn sm danger" @click="deleteCurrentImageJob">
                        <Icon icon="lucide:trash-2" width="13" height="13" />
                        <span>删除此条记录</span>
                      </button>
                      <button type="button" class="ka-btn sm" @click="dismissAllCurrentJobErrors">关闭</button>
                    </div>
                  </div>
                </div>

                <!-- Ordered Left-to-Right Equal-Ratio Batch Grid (Images + Shimmer Skeletons + Slot Error Cards) -->
                <div
                  v-else
                  class="ka-batch-grid"
                  :class="batchGridClass"
                  :style="{ '--batch-aspect-ratio': String(batchCardAspectNumber) }"
                >
                  <template v-for="slot in stageBatchSlots" :key="slot.key">
                    <!-- 1) Completed Image Slot -->
                    <article
                      v-if="slot.kind === 'image' && slot.image"
                      class="ka-art-card is-batch-card"
                      :class="{ 'is-single-hero': stageBatchSlots.length === 1 }"
                      :style="stageBatchSlots.length > 1 ? { aspectRatio: batchCardAspectCss } : undefined"
                    >
                      <div v-if="!isImgLoaded(slot.image.url)" class="ka-img-shimmer" aria-hidden="true"></div>
                      <img
                        v-if="slot.image.url"
                        :src="slot.image.url"
                        alt=""
                        class="ka-progressive-img"
                        :class="{ 'is-loaded': isImgLoaded(slot.image.url) }"
                        style="cursor: zoom-in"
                        @load="markImgLoaded(slot.image.url)"
                        @error="markImgLoaded(slot.image.url)"
                        @click="openGeneratedImage(slot.image)"
                      />
                      <template v-if="slot.image.url">
                        <div class="ka-card-scrim" aria-hidden="true"></div>
                        <div class="ka-hover-dock" @click.stop>
                          <button
                            v-if="job.prompt || job.references?.length"
                            type="button"
                            class="ka-dock-btn"
                            title="回填该图的提示词、比例与原参考图"
                            @click="reuseArtworkRecipe(job)"
                          >
                            <Icon icon="lucide:wand-sparkles" width="13" height="13" />
                            <span>同款词</span>
                          </button>
                          <button
                            type="button"
                            class="ka-dock-btn"
                            title="送入微画布拼贴、画箭头或涂抹局部重绘蒙版"
                            @click="openCanvasForAsset({ id: slot.image.id, name: `结果 ${slot.image.index}`, url: slot.image.url })"
                          >
                            <Icon icon="lucide:paintbrush" width="13" height="13" />
                            <span>画布精修</span>
                          </button>
                          <button
                            type="button"
                            class="ka-dock-btn"
                            title="将此生成结果设为参考图继续精修"
                            @click="sendAssetToImage({ id: slot.image.id, name: `结果 ${slot.image.index}`, url: slot.image.url, prompt: job.prompt })"
                          >
                            <Icon icon="lucide:image-plus" width="13" height="13" />
                            <span>参考图</span>
                          </button>
                          <button
                            type="button"
                            class="ka-dock-btn"
                            title="归档到作品归档（从画作舞台移出，不删除）"
                            @click="archiveAssets([{ id: slot.image.id }], true)"
                          >
                            <Icon icon="lucide:archive" width="13" height="13" />
                            <span>归档</span>
                          </button>
                          <button
                            v-if="videoEnabled"
                            type="button"
                            class="ka-dock-btn"
                            title="以此图作为首帧生成视频"
                            @click="sendAssetToVideo({ id: slot.image.id, name: `结果 ${slot.image.index}`, url: slot.image.url, remote_url: slot.image.remote_url, prompt: job.prompt })"
                          >
                            <Icon icon="lucide:clapperboard" width="13" height="13" />
                            <span>转视频</span>
                          </button>
                          <span class="ka-dock-sep" aria-hidden="true"></span>
                          <a
                            :href="downloadHref(slot.image.url)"
                            download
                            class="ka-dock-btn"
                            title="下载原图"
                            @click.prevent.stop="downloadMediaFile(slot.image.url, slot.image.output || `${deriveSmartJobTitle(job.prompt, job.name, 'image')}-${slot.image.index}.png`)"
                          >
                            <Icon icon="lucide:download" width="13" height="13" />
                            <span>下载</span>
                          </a>
                        </div>
                      </template>
                    </article>

                    <!-- 2) Live Rendering Skeleton Slot -->
                    <div
                      v-else-if="slot.kind === 'loading'"
                      class="ka-batch-skeleton-card"
                      :style="{ aspectRatio: batchCardAspectCss }"
                    >
                      <div class="ka-img-shimmer" aria-hidden="true"></div>
                      <div class="ka-skeleton-center">
                        <div class="ka-skeleton-ring">
                          <Icon icon="lucide:loader-circle" class="spin" width="17" height="17" />
                        </div>
                        <strong class="ka-skeleton-title">正在渲染第 {{ slot.displayIndex }} 张</strong>
                        <span class="ka-skeleton-sub">{{ elapsed }}s</span>
                      </div>
                    </div>

                    <!-- 3) Per-Slot Dismissible & Retryable Error Card -->
                    <article
                      v-else-if="slot.kind === 'error' && slot.parsedError"
                      class="ka-slot-error-card"
                      :style="{ aspectRatio: batchCardAspectCss }"
                    >
                      <header class="ka-slot-err-head">
                        <div class="ka-slot-err-badge">
                          <Icon icon="lucide:triangle-alert" width="13.5" height="13.5" />
                          <span>第 {{ slot.displayIndex }} 张未完成</span>
                        </div>
                        <button
                          type="button"
                          class="ka-slot-err-close"
                          title="移除此张报错卡片"
                          @click="dismissBatchFailure(slot.failureKey!)"
                        >
                          <Icon icon="lucide:x" width="13.5" height="13.5" />
                        </button>
                      </header>

                      <div class="ka-slot-err-body">
                        <strong class="ka-slot-err-title">{{ slot.parsedError.title }}</strong>
                        <p class="ka-slot-err-desc">{{ slot.parsedError.summary }}</p>
                      </div>

                      <footer class="ka-slot-err-foot">
                        <button
                          type="button"
                          class="ka-btn sm primary"
                          :disabled="isImageSubmitLocked || ['queued', 'running'].includes(String(job?.status || ''))"
                          @click="retryFailedBatchSlot(slot.failureKey!)"
                        >
                          <Icon icon="lucide:rotate-ccw" width="12.5" height="12.5" />
                          <span>补画此张</span>
                        </button>
                        <button
                          type="button"
                          class="ka-btn sm"
                          @click="dismissBatchFailure(slot.failureKey!)"
                        >
                          <span>移除</span>
                        </button>
                      </footer>
                    </article>
                  </template>
                </div>
              </template>

              <!-- Continuous Folder Artwork Wall: stays visible right below active batch so consecutive generations accumulate naturally -->
              <template v-if="stageFeedImages.length">
                <div v-if="job" class="ka-folder-feed-divider">
                  <span><strong>{{ activeProjectName }}</strong> 待归档作品 ({{ stageFeedImages.length }})</span>
                  <button type="button" class="ka-btn sm" style="height: 24px; padding: 0 10px" @click="archiveStageFeed">
                    全部归档
                  </button>
                </div>
                <div class="ka-true-masonry">
                  <div
                    v-for="(col, colIdx) in balancedBoardColumns"
                    :key="colIdx"
                    class="ka-masonry-col"
                  >
                    <article
                      v-for="img in col"
                      :key="img.id"
                      class="ka-art-card"
                      :style="img.width && img.height && !isImgLoaded(img.url) ? { aspectRatio: `${img.width} / ${img.height}` } : undefined"
                    >
                      <button
                        type="button"
                        class="ka-card-star-btn"
                        :class="{ 'is-starred': Boolean(img.starred) }"
                        :title="img.starred ? '取消星标常用' : '设为星标常用（支持跨文件夹一键引用）'"
                        @click.stop="toggleStarAsset(img)"
                      >
                        <Icon :icon="img.starred ? 'lucide:star-filled' : 'lucide:star'" width="13" height="13" />
                      </button>
                      <div v-if="!isImgLoaded(img.url)" class="ka-img-shimmer" aria-hidden="true"></div>
                      <img
                        :src="img.url"
                        :alt="img.name"
                        loading="lazy"
                        class="ka-progressive-img"
                        :class="{ 'is-loaded': isImgLoaded(img.url) }"
                        style="cursor: zoom-in"
                        @load="markImgLoaded(img.url)"
                        @error="markImgLoaded(img.url)"
                        @click="openGalleryImage(img)"
                      />
                      <div class="ka-card-scrim" aria-hidden="true"></div>
                      <div class="ka-hover-dock" @click.stop>
                        <button
                          v-if="img.prompt || img.references?.length"
                          type="button"
                          class="ka-dock-btn"
                          :title="img.references?.length ? `复用该图的提示词与 ${img.references.length} 张原参考图` : '复用该图的提示词与参数'"
                          @click="reuseArtworkRecipe(img)"
                        >
                          <Icon icon="lucide:wand-sparkles" width="13" height="13" />
                          <span>{{ img.references?.length ? '词+参' : '同款词' }}</span>
                        </button>
                        <button type="button" class="ka-dock-btn" title="送入微画布拼贴或涂抹局部重绘" @click="openCanvasForAsset(img)">
                          <Icon icon="lucide:paintbrush" width="13" height="13" />
                          <span>精修</span>
                        </button>
                        <button type="button" class="ka-dock-btn" title="将此图设为参考图继续精修" @click="sendAssetToImage(img)">
                          <Icon icon="lucide:image-plus" width="13" height="13" />
                          <span>参考图</span>
                        </button>
                        <button type="button" class="ka-dock-btn" title="归档到作品归档（从画作舞台移出，不删除）" @click="archiveAssets([img], true)">
                          <Icon icon="lucide:archive" width="13" height="13" />
                          <span>归档</span>
                        </button>
                        <button v-if="videoEnabled" type="button" class="ka-dock-btn" title="以此图作为首帧生成视频" @click="sendAssetToVideo(img)">
                          <Icon icon="lucide:clapperboard" width="13" height="13" />
                          <span>转视频</span>
                        </button>
                        <span class="ka-dock-sep" aria-hidden="true"></span>
                        <a
                          :href="downloadHref(img.url)"
                          :download="img.name"
                          class="ka-dock-btn"
                          title="下载原图"
                          @click.prevent.stop="downloadMediaFile(img.url, img.name)"
                        >
                          <Icon icon="lucide:download" width="13" height="13" />
                          <span>下载</span>
                        </a>
                      </div>
                    </article>
                  </div>
                </div>
              </template>

              <div v-else-if="!job" class="ka-stage-placeholder">
                <Icon icon="lucide:folder-open" width="24" height="24" />
                <span>当前文件夹「{{ activeProjectName }}」暂无画作，在左侧配置提示词后点击「立即生成」，连续出图会自动沉淀在此文件夹内</span>
              </div>
            </div>
          </div>
        </section>

        <!-- ---------- PAGE 3: 视频 (全量模型参数) ---------- -->
        <section
          v-else-if="activeView === 'video'"
          key="video"
          class="ka-workbench"
          :class="`mobile-pane-${mobileStudioPane}`"
        >
          <div class="ka-mobile-studio-bar">
            <SegmentedTabs
              v-model="mobileStudioPane"
              :options="videoMobilePaneOptions"
              variant="capsule"
              size="sm"
              block
              aria-label="视频视图切换"
            />
          </div>

          <aside class="ka-control-card" aria-label="视频控制栏">
            <div class="ka-field">
              <div class="ka-label" style="flex-wrap: wrap; gap: 6px">
                <span>运镜与动作描述</span>
                <div style="display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap">
                  <button
                    type="button"
                    class="ka-link"
                    style="font-size: 11.5px"
                    title="输入 @ 或点击此处选择/上传图片、视频或音频引用"
                    @click="videoMentionEl?.openMenuAtCursor()"
                  >
                    @ 引用素材
                  </button>
                  <button
                    v-for="tag in videoPromptRefTags.slice(0, 5)"
                    :key="tag"
                    type="button"
                    class="ka-link"
                    style="font-size: 11.5px"
                    @click="insertVideoRefTag(tag)"
                  >
                    + {{ tag }}
                  </button>
                </div>
              </div>
              <PromptMentionPopover
                ref="videoMentionEl"
                v-model="videoForm.prompt"
                :items="videoMentionItems"
                :image-count="totalVideoRefImages"
                :video-count="totalVideoRefVideos"
                :audio-count="totalVideoRefAudios"
                :can-upload-image="!isSeedanceEditOrExtend && totalVideoRefImages < maxVideoRefImages && totalVideoAllRefs < maxTotalVideoRefs"
                :can-pick-gallery-image="!isSeedanceEditOrExtend && totalVideoRefImages < maxVideoRefImages && totalVideoAllRefs < maxTotalVideoRefs && allImageAssets.length > 0"
                :can-upload-video="(isSeedanceEditOrExtend && totalVideoRefVideos < 1) || (!isSeedanceEditOrExtend && Boolean(currentVideoSpec.supports_reference_videos) && !videoLastFramePreview && totalVideoRefVideos < maxVideoRefVideos && totalVideoAllRefs < maxTotalVideoRefs)"
                :can-pick-gallery-video="allVideoAssets.length > 0 && ((isSeedanceEditOrExtend && totalVideoRefVideos < 1) || (!isSeedanceEditOrExtend && Boolean(currentVideoSpec.supports_reference_videos) && !videoLastFramePreview && totalVideoRefVideos < maxVideoRefVideos && totalVideoAllRefs < maxTotalVideoRefs))"
                :can-upload-audio="!isSeedanceEditOrExtend && Boolean(currentVideoSpec.supports_reference_audios) && !videoLastFramePreview && totalVideoRefAudios < maxVideoRefAudios && totalVideoAllRefs < maxTotalVideoRefs"
                :syntax-mode="videoForm.model.toLowerCase() === 'minimax-h3' ? 'minimax' : 'at'"
                :placeholder="isSeedanceEditOrExtend
                  ? (videoForm.task_mode === 'extend' ? '描述从原视频结尾自然顺延的动作、镜头走向与氛围；输入 @ 关联 @视频1… (Cmd/Ctrl + Enter 生成)' : '描述对原视频画面的改写编辑要求；输入 @ 关联 @视频1…')
                  : (isGrokSingleFirstFrame ? '描述运镜与动作（Grok 首帧模式可留空直接生成）…' : '描述主体动作与镜头运动；输入 @ 可直接关联 @图1 / @视频1 / @音频1… (Cmd/Ctrl + Enter 生成)')"
                @submit="!isVideoSubmitLocked && canSubmitVideo && createVideoJob()"
                @request-upload-image="onVideoMentionRequestUploadImage"
                @request-pick-gallery-image="onVideoMentionRequestPickImage"
                @request-upload-video="onVideoMentionRequestUploadVideo"
                @request-pick-gallery-video="onVideoMentionRequestPickVideo"
                @request-upload-audio="onVideoMentionRequestUploadAudio"
                @highlight-asset="pulseHighlightAsset"
              />
            </div>

            <div class="ka-field">
              <div class="ka-label"><span>模型</span></div>
              <CustomSelect
                :model-value="resolveScopedModelValue(videoForm.connection_id, videoForm.model, videoModelSelectOptions)"
                :options="videoModelSelectOptions"
                variant="field"
                :unconfigured="!hasAnyReadyKey && !videoModelSelectOptions.length"
                :placeholder="!hasAnyReadyKey && !videoModelSelectOptions.length ? '请先配置密钥' : '选择视频模型'"
                search-placeholder="搜索视频模型或分组…"
                empty-text="当前密钥下暂无视频模型"
                show-empty-action
                empty-action-label="添加密钥"
                allow-custom
                :min-menu-width="368"
                @update:model-value="onPickScopedVideoModel($event)"
                @intercept="openSettings('connections')"
                @empty-action="openSettings('connections'); startNewConnection()"
              />
            </div>

            <div v-if="currentVideoSpec.modes.length > 1" class="ka-field">
              <div class="ka-label"><span>创作模式</span></div>
              <SegmentedTabs
                :model-value="videoForm.task_mode"
                :options="videoTaskModeOptions"
                variant="capsule"
                size="sm"
                block
                aria-label="视频创作模式"
                @update:model-value="onSwitchVideoTaskMode(String($event))"
              />
            </div>

            <!-- Dedicated single-video source panel for Seedance edit / extend -->
            <template v-if="isSeedanceEditOrExtend">
              <div class="ka-field" style="padding: 10px 12px; border-radius: 12px; background: var(--st-inset); border: 1px solid var(--st-border); gap: 8px">
                <div class="ka-label">
                  <span>原视频素材 ({{ Math.min(1, totalVideoRefVideos) }}/1 必填)</span>
                  <div style="display: inline-flex; align-items: center; gap: 10px">
                    <button v-if="allVideoAssets.length" type="button" class="ka-link" @click="videoVideoAssetPickerOpen = !videoVideoAssetPickerOpen">
                      作品选视频
                    </button>
                    <button type="button" class="ka-link" @click="videoVideoUrlOpen = !videoVideoUrlOpen">
                      视频链接
                    </button>
                  </div>
                </div>
                <input ref="videoRefVideoInput" type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" style="display: none" @change="onVideoRefVideoPick" />
                <div class="ka-ref-grid">
                  <div
                    v-for="(clip, cIdx) in videoClipQueue.slice(0, 1)"
                    :key="clip.id"
                    class="ka-ref-tile is-ordered"
                    :class="{ 'is-highlighted': highlightedAssetKey === clip.id }"
                    :title="clip.name"
                  >
                    <video
                      v-if="clip.previewUrl"
                      :src="clip.previewUrl"
                      muted
                      playsinline
                      preload="metadata"
                      style="width: 100%; height: 100%; object-fit: cover"
                    ></video>
                    <div v-else style="width: 100%; height: 100%; display: grid; place-items: center; color: var(--st-text-2)">
                      <Icon icon="lucide:film" width="16" height="16" />
                    </div>
                    <button type="button" class="ka-ref-idx-badge" @click.stop="insertVideoRefTag(`@视频${cIdx + 1}`)">
                      @视频{{ cIdx + 1 }}
                    </button>
                    <button type="button" class="ka-ref-del" @click.stop="removeVideoClipItem(clip.id)">
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </div>
                  <button
                    v-if="totalVideoRefVideos < 1"
                    type="button"
                    class="ka-ref-dash is-ordered"
                    title="上传本地原视频 (.mp4 / .mov / .webm，上限 256MB)"
                    @click="videoRefVideoInput?.click()"
                  >
                    <Icon icon="lucide:video" width="17" height="17" />
                  </button>
                </div>
                <div v-if="videoVideoAssetPickerOpen && boardVideoAssets.length" class="ka-ref-grid" style="padding: 6px; background: var(--st-bg); border-radius: 9px">
                  <div
                    v-for="vid in boardVideoAssets.slice(0, 8)"
                    :key="vid.id"
                    role="button"
                    tabindex="0"
                    class="ka-ref-tile ka-picker-tile"
                    style="width: 52px; height: 40px"
                    :title="`选用「${vid.name}」`"
                    @click="pickGalleryVideoForRef(vid, true)"
                    @keydown.enter.prevent="pickGalleryVideoForRef(vid, true)"
                  >
                    <video :src="vid.url" muted playsinline preload="metadata" style="width: 100%; height: 100%; object-fit: cover"></video>
                    <button
                      type="button"
                      class="ka-ref-del"
                      title="删除此引用视频"
                      aria-label="删除此引用视频"
                      @click.stop="deleteQuickReferenceAsset(vid)"
                    >
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </div>
                </div>
                <div v-if="videoVideoUrlOpen" style="display: flex; gap: 6px">
                  <input
                    v-model="videoVideoUrlDraft"
                    type="url"
                    class="ka-input"
                    style="height: 30px; font-size: 12px"
                    placeholder="粘贴公网 https://...mp4 视频链接"
                    @keydown.enter.prevent="addVideoRefVideoUrl(true)"
                  />
                  <button type="button" class="ka-btn sm" style="height: 30px; flex-shrink: 0" @click="addVideoRefVideoUrl(true)">填入</button>
                </div>
                <small style="font-size: 11.5px; color: var(--st-text-3); line-height: 1.45">
                  {{ videoForm.task_mode === 'extend' ? '续拍延长：仅传 1 段原视频（不可混传图片/音频），按下方时长从结尾续拍，清晰度最高 720p。' : '视频编辑：仅传 1 段原视频（不可混传图片/音频），建议时长填原片秒数，清晰度最高 720p。' }}
                </small>
              </div>
            </template>

            <!-- Multimodal references in standard generate mode -->
            <template v-else>
              <div class="ka-field-row" style="align-items: flex-start; gap: 12px">
                <div class="ka-field" style="flex: 1; min-width: 0">
                  <div class="ka-label">
                    <span>{{ totalVideoRefImages > 0 ? `参考图 (${totalVideoRefImages}/${maxVideoRefImages})` : '首帧 / 多参考图' }}</span>
                    <div style="display: inline-flex; align-items: center; gap: 8px">
                      <button type="button" class="ka-link" title="用微画布跨夹拼贴首帧或绘制镜头运动方向箭头" @click="openCanvasComposerFromVideo">
                        画布首帧
                      </button>
                      <button v-if="allImageAssets.length" type="button" class="ka-link" @click="videoAssetPickerOpen = !videoAssetPickerOpen">
                        作品选图
                      </button>
                      <button type="button" class="ka-link" @click="videoImageUrlOpen = !videoImageUrlOpen">
                        链接
                      </button>
                    </div>
                  </div>
                  <input ref="videoFileInput" type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif" style="display: none" @change="onVideoFilePick" />
                  <div
                    class="ka-ref-grid"
                    @dragover.prevent
                    @drop.prevent="onVideoImageDrop"
                  >
                    <div
                      v-for="(vImg, vIdx) in videoImageQueue"
                      :key="vImg.id"
                      class="ka-ref-tile is-ordered"
                      :class="{
                        'is-highlighted': highlightedAssetKey === vImg.id,
                        'is-drop-target': dragSortOverKey === `vimg:${vIdx}`,
                      }"
                      :title="`第 ${vIdx + 1} 张参考图：${vImg.name}（拖拽或点击底部箭头可调整上传顺序）`"
                      draggable="true"
                      @dragstart="onRefTileDragStart('vimg', vIdx, $event)"
                      @dragover.prevent="onRefTileDragOver('vimg', vIdx)"
                      @dragleave="onRefTileDragLeave('vimg', vIdx)"
                      @drop.stop.prevent="onRefTileDrop('vimg', vIdx)"
                      @dragend="onRefTileDragEnd"
                    >
                      <img :src="vImg.previewUrl" :alt="vImg.name" referrerpolicy="no-referrer" />
                      <button
                        type="button"
                        class="ka-ref-idx-badge"
                        :title="`点击在提示词插入 ${formatVideoImgTag(vIdx + 1)}`"
                        @click.stop="insertVideoRefTag(formatVideoImgTag(vIdx + 1))"
                      >
                        {{ formatVideoImgBadge(vIdx) }}
                      </button>
                      <button type="button" class="ka-ref-del" title="移除此参考图" @click.stop="removeVideoImageItem(vImg.id)">
                        <Icon icon="lucide:x" width="10" height="10" />
                      </button>
                      <div v-if="videoImageQueue.length > 1" class="ka-ref-order-bar">
                        <button
                          type="button"
                          class="ka-ref-move-btn"
                          :disabled="vIdx === 0"
                          title="向前移动顺位"
                          @click.stop="moveVideoImageOrder(vIdx, -1)"
                        >
                          <Icon icon="lucide:arrow-left" width="10" height="10" />
                        </button>
                        <button
                          type="button"
                          class="ka-ref-move-btn"
                          :disabled="vIdx === videoImageQueue.length - 1"
                          title="向后移动顺位"
                          @click.stop="moveVideoImageOrder(vIdx, 1)"
                        >
                          <Icon icon="lucide:arrow-right" width="10" height="10" />
                        </button>
                      </div>
                    </div>
                    <button
                      v-if="totalVideoRefImages < maxVideoRefImages && totalVideoAllRefs < maxTotalVideoRefs"
                      type="button"
                      class="ka-ref-dash is-ordered"
                      :title="`上传首帧或多张参考图（当前模型最多 ${maxVideoRefImages} 张，可拖拽调序）`"
                      @click="videoFileInput?.click()"
                    >
                      <Icon icon="lucide:plus" width="17" height="17" />
                    </button>
                  </div>
                </div>

                <div v-if="currentVideoSpec.supports_last_frame && !totalVideoRefVideos && !totalVideoRefAudios" class="ka-field" style="flex: 0 0 92px; min-width: 0">
                  <div class="ka-label">
                    <span>尾帧控制</span>
                  </div>
                  <input ref="videoLastFrameInput" type="file" accept="image/png,image/jpeg,image/webp" style="display: none" @change="onVideoLastFramePick" />
                  <div class="ka-ref-grid">
                    <div v-if="videoLastFramePreview" class="ka-ref-tile is-ordered" style="cursor: default">
                      <img :src="videoLastFramePreview" alt="尾帧" />
                      <span class="ka-ref-idx-badge" style="cursor: default">尾帧</span>
                      <button type="button" class="ka-ref-del" @click="clearVideoLastFrame"><Icon icon="lucide:x" width="10" height="10" /></button>
                    </div>
                    <button v-else type="button" class="ka-ref-dash is-ordered" title="上传尾帧过渡图 (last_frame)" @click="videoLastFrameInput?.click()">
                      <Icon icon="lucide:plus" width="17" height="17" />
                    </button>
                  </div>
                </div>
              </div>

              <div v-if="videoForm.model.toLowerCase() === 'grok-imagine-video-1.5' && totalVideoRefImages === 1 && !videoLastFramePreview" style="display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: -4px">
                <small style="font-size: 11.5px; color: var(--st-text-3)">单图用途：</small>
                <div style="display: inline-flex; gap: 6px">
                  <button
                    type="button"
                    class="ka-filter-pill"
                    style="height: 24px; padding: 0 9px; font-size: 11.5px"
                    :class="{ active: videoForm.grok_ref_mode !== 'reference' }"
                    @click="videoForm.grok_ref_mode = 'first_frame'"
                  >
                    首帧起始 (可免词/1080p)
                  </button>
                  <button
                    type="button"
                    class="ka-filter-pill"
                    style="height: 24px; padding: 0 9px; font-size: 11.5px"
                    :class="{ active: videoForm.grok_ref_mode === 'reference' }"
                    @click="videoForm.grok_ref_mode = 'reference'; if (videoForm.resolution === '1080p') videoForm.resolution = '720p'"
                  >
                    主体参考 (最高720p)
                  </button>
                </div>
              </div>

              <div v-if="videoAssetPickerOpen && allImageAssets.length" style="margin-top: -4px; padding: 8px; background: var(--st-inset); border-radius: 10px; display: flex; flex-direction: column; gap: 7px">
                <div class="ka-picker-scope-bar" style="align-self: flex-start">
                  <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'current' }" @click="refPickerScope = 'current'">当前文件夹</button>
                  <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'starred' }" @click="refPickerScope = 'starred'">星标常用</button>
                  <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'all' }" @click="refPickerScope = 'all'">全部文件夹</button>
                </div>
                <div v-if="scopedPickerImages.length" class="ka-ref-grid">
                  <div
                    v-for="img in scopedPickerImages.slice(0, 16)"
                    :key="img.id"
                    role="button"
                    tabindex="0"
                    class="ka-ref-tile ka-picker-tile"
                    style="width: 46px; height: 46px"
                    :title="`点击追加「${img.name}」为参考图`"
                    @click="pickGalleryImageForVideo(img)"
                    @keydown.enter.prevent="pickGalleryImageForVideo(img)"
                  >
                    <img :src="img.url" alt="" />
                    <button
                      type="button"
                      class="ka-ref-del"
                      title="删除此引用图片"
                      aria-label="删除此引用图片"
                      @click.stop="deleteQuickReferenceAsset(img)"
                    >
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </div>
                </div>
                <div v-else style="font-size: 11.5px; color: var(--st-text-3)">暂无匹配图片，可切至「全部文件夹」选用</div>
              </div>

              <div v-if="videoImageUrlOpen" style="display: flex; gap: 6px; margin-top: -4px">
                <input
                  v-model="videoImageUrlDraft"
                  type="url"
                  class="ka-input"
                  style="height: 30px; font-size: 12px"
                  placeholder="粘贴公网 https://... 参考图链接"
                  @keydown.enter.prevent="addVideoRefImageUrl"
                />
                <button type="button" class="ka-btn sm" style="height: 30px; flex-shrink: 0" @click="addVideoRefImageUrl">添加</button>
              </div>

              <!-- Reference Videos (Seedance x6, Wan 3.0, MAGI-2) -->
              <div v-if="currentVideoSpec.supports_reference_videos && !videoLastFramePreview" class="ka-field">
                <div class="ka-label">
                  <span>{{ totalVideoRefVideos > 0 ? `参考视频 (${totalVideoRefVideos}/${maxVideoRefVideos})` : `参考视频 (最多 ${maxVideoRefVideos} 段)` }}</span>
                  <div style="display: inline-flex; align-items: center; gap: 10px">
                    <button v-if="allVideoAssets.length" type="button" class="ka-link" @click="videoVideoAssetPickerOpen = !videoVideoAssetPickerOpen">
                      作品选视频
                    </button>
                    <button type="button" class="ka-link" @click="videoVideoUrlOpen = !videoVideoUrlOpen">
                      视频链接
                    </button>
                  </div>
                </div>
                <input ref="videoRefVideoInput" type="file" multiple accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" style="display: none" @change="onVideoRefVideoPick" />
                <div class="ka-ref-grid">
                  <div
                    v-for="(clip, cIdx) in videoClipQueue"
                    :key="clip.id"
                    class="ka-ref-tile is-ordered"
                    :class="{
                      'is-highlighted': highlightedAssetKey === clip.id,
                      'is-drop-target': dragSortOverKey === `vclip:${cIdx}`,
                    }"
                    :title="`第 ${cIdx + 1} 段参考视频：${clip.name}${clip.durationSeconds ? ` (${Math.round(clip.durationSeconds)}s)` : ''}`"
                    draggable="true"
                    @dragstart="onRefTileDragStart('vclip', cIdx, $event)"
                    @dragover.prevent="onRefTileDragOver('vclip', cIdx)"
                    @dragleave="onRefTileDragLeave('vclip', cIdx)"
                    @drop.stop.prevent="onRefTileDrop('vclip', cIdx)"
                    @dragend="onRefTileDragEnd"
                  >
                    <video
                      v-if="clip.previewUrl"
                      :src="clip.previewUrl"
                      muted
                      playsinline
                      preload="metadata"
                      style="width: 100%; height: 100%; object-fit: cover"
                    ></video>
                    <div v-else style="width: 100%; height: 100%; display: grid; place-items: center; color: var(--st-text-2)">
                      <Icon icon="lucide:film" width="16" height="16" />
                    </div>
                    <button
                      type="button"
                      class="ka-ref-idx-badge"
                      :title="`点击在提示词插入 @视频${cIdx + 1}`"
                      @click.stop="insertVideoRefTag(`@视频${cIdx + 1}`)"
                    >
                      @视频{{ cIdx + 1 }}
                    </button>
                    <button type="button" class="ka-ref-del" title="移除此参考视频" @click.stop="removeVideoClipItem(clip.id)">
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                    <div v-if="videoClipQueue.length > 1" class="ka-ref-order-bar">
                      <button
                        type="button"
                        class="ka-ref-move-btn"
                        :disabled="cIdx === 0"
                        title="向前移动顺位"
                        @click.stop="moveVideoClipOrder(cIdx, -1)"
                      >
                        <Icon icon="lucide:arrow-left" width="10" height="10" />
                      </button>
                      <button
                        type="button"
                        class="ka-ref-move-btn"
                        :disabled="cIdx === videoClipQueue.length - 1"
                        title="向后移动顺位"
                        @click.stop="moveVideoClipOrder(cIdx, 1)"
                      >
                        <Icon icon="lucide:arrow-right" width="10" height="10" />
                      </button>
                    </div>
                  </div>
                  <button
                    v-if="totalVideoRefVideos < maxVideoRefVideos && totalVideoAllRefs < maxTotalVideoRefs"
                    type="button"
                    class="ka-ref-dash is-ordered"
                    :title="`上传本地参考视频 (.mp4 / .mov / .webm，单段上限 256MB，最多 ${maxVideoRefVideos} 段)`"
                    @click="videoRefVideoInput?.click()"
                  >
                    <Icon icon="lucide:video" width="17" height="17" />
                  </button>
                </div>
                <div v-if="videoVideoAssetPickerOpen && allVideoAssets.length" style="padding: 8px; background: var(--st-inset); border-radius: 10px; display: flex; flex-direction: column; gap: 7px">
                  <div class="ka-picker-scope-bar" style="align-self: flex-start">
                    <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'current' }" @click="refPickerScope = 'current'">当前文件夹</button>
                    <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'starred' }" @click="refPickerScope = 'starred'">星标常用</button>
                    <button type="button" class="ka-scope-pill" :class="{ active: refPickerScope === 'all' }" @click="refPickerScope = 'all'">全部文件夹</button>
                  </div>
                  <div v-if="scopedPickerVideos.length" class="ka-ref-grid">
                    <div
                      v-for="vid in scopedPickerVideos.slice(0, 12)"
                      :key="vid.id"
                      role="button"
                      tabindex="0"
                      class="ka-ref-tile ka-picker-tile"
                      style="width: 52px; height: 40px"
                      :title="`点击添加「${vid.name}」为参考视频`"
                      @click="pickGalleryVideoForRef(vid, false)"
                      @keydown.enter.prevent="pickGalleryVideoForRef(vid, false)"
                    >
                      <video :src="vid.url" muted playsinline preload="metadata" style="width: 100%; height: 100%; object-fit: cover"></video>
                      <button
                        type="button"
                        class="ka-ref-del"
                        title="删除此引用视频"
                        aria-label="删除此引用视频"
                        @click.stop="deleteQuickReferenceAsset(vid)"
                      >
                        <Icon icon="lucide:x" width="10" height="10" />
                      </button>
                    </div>
                  </div>
                  <div v-else style="font-size: 11.5px; color: var(--st-text-3)">暂无匹配视频，可切至「全部文件夹」选用</div>
                </div>
                <div v-if="videoVideoUrlOpen" style="display: flex; gap: 6px">
                  <input
                    v-model="videoVideoUrlDraft"
                    type="url"
                    class="ka-input"
                    style="height: 30px; font-size: 12px"
                    placeholder="粘贴公网 https://...mp4 参考视频链接"
                    @keydown.enter.prevent="addVideoRefVideoUrl(false)"
                  />
                  <button type="button" class="ka-btn sm" style="height: 30px; flex-shrink: 0" @click="addVideoRefVideoUrl(false)">添加</button>
                </div>
              </div>

              <!-- Reference Audios (Seedance x6, Wan 3.0, MAGI-2, MiniMax H3) -->
              <div v-if="currentVideoSpec.supports_reference_audios && !videoLastFramePreview" class="ka-field">
                <div class="ka-label">
                  <span>{{ totalVideoRefAudios > 0 ? `参考音频 (${totalVideoRefAudios}/${maxVideoRefAudios})` : `参考音频 (最多 ${maxVideoRefAudios} 段)` }}</span>
                  <button type="button" class="ka-link" @click="videoAudioUrlOpen = !videoAudioUrlOpen">
                    音频链接
                  </button>
                </div>
                <input ref="videoRefAudioInput" type="file" multiple accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/flac,.mp3,.wav,.m4a,.aac,.ogg,.flac" style="display: none" @change="onVideoRefAudioPick" />
                <div style="display: flex; flex-wrap: wrap; gap: 6px; align-items: center">
                  <span
                    v-for="(aud, aIdx) in videoAudioQueue"
                    :key="aud.id"
                    class="ka-pill"
                    :class="{ ok: highlightedAssetKey === aud.id }"
                    style="display: inline-flex; align-items: center; gap: 5px; max-width: 210px; padding-right: 4px"
                    :title="`第 ${aIdx + 1} 段参考音频：${aud.name}（点击标签插入 ${formatVideoAudioTag(aIdx + 1)}）`"
                  >
                    <button
                      type="button"
                      class="ka-link"
                      style="font-size: 11px; font-weight: 600"
                      @click="insertVideoRefTag(formatVideoAudioTag(aIdx + 1))"
                    >
                      {{ formatVideoAudioBadge(aIdx + 1) }}
                    </button>
                    <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap">{{ aud.name }}</span>
                    <button type="button" class="ka-icon-btn" style="width: 16px; height: 16px" @click="removeVideoAudioItem(aud.id)">
                      <Icon icon="lucide:x" width="10" height="10" />
                    </button>
                  </span>
                  <button
                    v-if="totalVideoRefAudios < maxVideoRefAudios && totalVideoAllRefs < maxTotalVideoRefs"
                    type="button"
                    class="ka-btn sm"
                    style="height: 28px; font-size: 12px"
                    :title="`上传本地参考音频 (.mp3 / .wav / .m4a，单段上限 30MB，最多 ${maxVideoRefAudios} 段)`"
                    @click="videoRefAudioInput?.click()"
                  >
                    <Icon icon="lucide:music" width="13" height="13" />
                    <span>上传音频</span>
                  </button>
                </div>
                <div v-if="videoAudioUrlOpen" style="display: flex; gap: 6px">
                  <input
                    v-model="videoAudioUrlDraft"
                    type="url"
                    class="ka-input"
                    style="height: 30px; font-size: 12px"
                    placeholder="粘贴公网 https://...mp3/.wav 音频链接"
                    @keydown.enter.prevent="addVideoRefAudioUrl"
                  />
                  <button type="button" class="ka-btn sm" style="height: 30px; flex-shrink: 0" @click="addVideoRefAudioUrl">添加</button>
                </div>
              </div>

              <small
                v-if="!currentVideoSpec.supports_reference_videos && videoForm.model"
                style="font-size: 11.5px; color: var(--st-text-3); margin-top: -4px; line-height: 1.4"
              >
                当前模型不支持参考视频；切换 Seedance / Wan 3.0 / MAGI-2 可上传参考视频{{ currentVideoSpec.supports_reference_audios ? '' : '与音频' }}。
              </small>
            </template>

            <div v-if="videoForm.model.toLowerCase() === 'minimax-h3'" class="ka-field">
              <div class="ka-label"><span>镜头戏剧风格</span></div>
              <SegmentedTabs
                v-model="videoForm.style"
                :options="minimaxStyleOptions"
                variant="capsule"
                size="sm"
                block
                aria-label="MiniMax H3 风格"
              />
              <div style="display: flex; align-items: center; gap: 6px; margin-top: 4px">
                <input
                  v-model="videoForm.seed"
                  type="number"
                  min="0"
                  max="2147483647"
                  class="ka-input"
                  style="height: 30px; font-size: 12px"
                  placeholder="随机种子 Seed (可选，0 - 2147483647)"
                />
                <button
                  type="button"
                  class="ka-btn sm"
                  style="height: 30px; flex-shrink: 0"
                  title="随机生成一个固定种子"
                  @click="videoForm.seed = String(Math.floor(Math.random() * 2147483647))"
                >
                  随机
                </button>
                <button
                  v-if="videoForm.seed !== ''"
                  type="button"
                  class="ka-btn sm"
                  style="height: 30px; flex-shrink: 0"
                  @click="videoForm.seed = ''"
                >
                  清空
                </button>
              </div>
            </div>

            <div class="ka-field">
              <div class="ka-label"><span>画幅比例</span></div>
              <div class="ka-ratio-grid" :class="currentVideoSpec.ratios.length > 4 ? 'cols-3' : 'cols-4'">
                <button
                  v-for="r in currentVideoSpec.ratios"
                  :key="r"
                  type="button"
                  class="ka-ratio-tile"
                  :class="{ active: videoForm.aspect_ratio === r }"
                  @click="videoForm.aspect_ratio = r"
                >
                  <span class="ka-ratio-shape" :style="ratioShapeStyle(r)"></span>
                  <span>{{ r }}</span>
                </button>
              </div>
            </div>

            <div class="ka-field">
              <div class="ka-label">
                <span>视频清晰度</span>
                <small
                  v-if="videoResolutionCapHint"
                  style="font-weight: 400; color: var(--st-text-3)"
                >
                  {{ videoResolutionCapHint }}
                </small>
              </div>
              <SegmentedTabs
                v-model="videoForm.resolution"
                :options="videoResolutionTabOptions"
                variant="capsule"
                size="sm"
                block
                aria-label="视频清晰度"
              />
            </div>

            <div class="ka-field">
              <div class="ka-label">
                <span>{{ videoForm.task_mode === 'extend' ? '续拍新增时长' : '镜头时长' }}</span>
                <div style="display: inline-flex; align-items: center; gap: 5px; font-weight: 400; color: var(--st-text-3)">
                  <input
                    v-model.number="videoForm.seconds"
                    type="number"
                    :min="currentVideoSpec.min_seconds"
                    :max="currentVideoSpec.max_seconds"
                    class="ka-input"
                    style="width: 54px; height: 24px; padding: 0 6px; font-size: 12px; text-align: center"
                    @change="videoForm.seconds = Math.max(currentVideoSpec.min_seconds, Math.min(currentVideoSpec.max_seconds, Math.round(Number(videoForm.seconds) || currentVideoSpec.default_seconds)))"
                  />
                  <small>秒 ({{ currentVideoSpec.min_seconds }}-{{ currentVideoSpec.max_seconds }}s)</small>
                </div>
              </div>
              <SegmentedTabs
                :model-value="availableVideoSeconds.includes(Number(videoForm.seconds)) ? Number(videoForm.seconds) : 0"
                :options="videoSecondsTabOptions"
                variant="capsule"
                size="sm"
                block
                aria-label="镜头时长"
                @update:model-value="Number($event) > 0 && (videoForm.seconds = Number($event))"
              />
            </div>

            <button
              type="button"
              class="ka-btn primary ka-submit-cta"
              :disabled="isVideoSubmitLocked || !canSubmitVideo"
              :title="videoCostEstimate.tooltip || undefined"
              @click="createVideoJob"
            >
              <Icon v-if="isVideoSubmitLocked" icon="lucide:loader-circle" class="spin" width="15" height="15" />
              <span>
                {{
                  videoSubmitting
                    ? '正在提交视频任务…'
                    : isVideoSubmitLocked
                      ? '体验通道运行中（限1并发，换自有密钥可并行）'
                      : (isSeedanceEditOrExtend && totalVideoRefVideos !== 1
                          ? '请先选入 1 段原视频'
                          : videoSubmitButtonText)
                }}
              </span>
            </button>
          </aside>

          <div class="ka-stage-card">
            <header class="ka-stage-head">
              <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
                <strong style="max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">
                  {{ videoJob ? deriveSmartJobTitle(videoJob.prompt, videoJob.name, 'video') : '视频放映舞台' }}
                </strong>
                <span v-if="videoJob" class="ka-pill">{{ videoJob.model }}</span>
                <span class="ka-pill">{{ videoJob ? `${videoJob.resolution || videoForm.resolution} / ${videoJob.aspect_ratio || videoForm.aspect_ratio} / ${videoJob.seconds || videoForm.seconds}s` : `${videoForm.resolution} / ${videoForm.aspect_ratio} / ${videoForm.seconds}s` }}</span>
                <span v-if="videoJob?.status === 'completed'" class="ka-pill ok">已完成</span>
              </div>

              <div style="display: flex; align-items: center; gap: 8px">
                <StageHistoryPopover
                  :items="videoHistoryItems"
                  :active-id="videoJob?.id || ''"
                  media-type="video"
                  wall-label="近期样片墙"
                  panel-title="视频创作记录"
                  @select="onPickVideoHistory"
                  @refill="refillFromVideoHistory"
                  @delete="deleteHistoryJobItem"
                  @delete-many="deleteHistoryJobIds"
                />
                <button
                  v-if="activeStageVideoAsset"
                  type="button"
                  class="ka-btn sm"
                  title="以当前成片作为原视频继续续拍延长 (Seedance)"
                  @click="sendVideoAssetToWorkbench(activeStageVideoAsset, 'extend')"
                >
                  续拍延长
                </button>
                <a
                  v-if="videoDownloadUrl"
                  :href="videoDownloadUrl"
                  download
                  class="ka-btn sm primary"
                  @click.prevent.stop="downloadMediaFile(rawVideoStageUrl, videoJob?.result?.videos?.[0]?.output || `${deriveSmartJobTitle(videoJob?.prompt, videoJob?.name, 'video')}.mp4`)"
                >下载 MP4</a>
                <button v-if="videoJob" type="button" class="ka-btn sm" @click="resetVideoCreation">新建</button>
              </div>
            </header>

            <div v-if="runningVideoJobs.length > 0" class="ka-parallel-strip">
              <div class="ka-parallel-strip-left">
                <span class="ka-parallel-badge">
                  <Icon icon="lucide:loader-circle" class="spin" width="12.5" height="12.5" />
                  <span>后台渲染 ({{ runningVideoJobs.length }})</span>
                </span>
                <button
                  v-for="rv in runningVideoJobs"
                  :key="rv.id"
                  type="button"
                  class="ka-parallel-pill"
                  :class="{ active: videoJob?.id === rv.id }"
                  :title="rv.prompt || rv.model"
                  @click="focusRunningVideoJob(rv)"
                >
                  <strong>{{ rv.model }}</strong>
                  <span>{{ extractJobProgressPercent(rv) > 0 ? `${extractJobProgressPercent(rv)}%` : '渲染中' }}</span>
                </button>
              </div>
              <small v-if="!isVideoOnPreset" class="ka-parallel-hint">左侧可随时切换其他视频模型并行提交</small>
              <small v-else class="ka-parallel-hint">体验通道限 1 并发，切换自有密钥可多任务并行</small>
            </div>

            <div class="ka-stage-body" :style="{ display: 'flex', flexDirection: 'column', gap: '18px', justifyContent: boardVideoAssets.length ? 'flex-start' : 'center' }">
              <div class="ka-video-theater">
                <video
                  v-if="videoJob?.result?.videos?.[0]?.url"
                  :src="videoJob.result.videos[0].url"
                  controls
                  autoplay
                  loop
                  playsinline
                  style="width: 100%; height: 100%; object-fit: contain"
                ></video>
                <div v-else-if="videoJob && ['queued', 'running'].includes(videoJob.status)" style="display: grid; gap: 10px; place-items: center; color: var(--st-text-2); font-size: 13px; width: min(280px, 84%)">
                  <Icon icon="lucide:loader-circle" class="spin" width="22" height="22" />
                  <span>
                    云端正在渲染视频
                    <template v-if="extractJobProgressPercent(videoJob) > 0">
                      {{ extractJobProgressPercent(videoJob) }}%
                    </template>
                    ({{ videoElapsed }}s)
                  </span>
                  <div class="ka-shimmer-track">
                    <div
                      v-if="extractJobProgressPercent(videoJob) > 0"
                      class="ka-progress-fill"
                      :style="{ width: `${Math.max(5, extractJobProgressPercent(videoJob))}%` }"
                    ></div>
                    <div v-else class="ka-shimmer-bar"></div>
                  </div>
                </div>
                <div v-else-if="videoJob?.error" class="ka-stage-error-card is-compact">
                  <button
                    type="button"
                    class="ka-slot-err-close"
                    title="关闭报错提示"
                    @click="videoJob = null"
                  >
                    <Icon icon="lucide:x" width="14" height="14" />
                  </button>
                  <div class="ka-stage-err-badge">
                    <Icon icon="lucide:triangle-alert" width="17" height="17" />
                  </div>
                  <strong class="ka-stage-err-title">{{ parseFriendlyJobError(videoJob.error).title }}</strong>
                  <p class="ka-stage-err-desc">{{ parseFriendlyJobError(videoJob.error).summary }}</p>
                  <div class="ka-stage-err-actions">
                    <button type="button" class="ka-btn sm primary" :disabled="isVideoSubmitLocked" @click="createVideoJob">
                      <Icon icon="lucide:rotate-ccw" width="13" height="13" />
                      <span>重新生成</span>
                    </button>
                    <button type="button" class="ka-btn sm danger" @click="deleteCurrentVideoJob">
                      <Icon icon="lucide:trash-2" width="13" height="13" />
                      <span>删除此条记录</span>
                    </button>
                    <button type="button" class="ka-btn sm" @click="videoJob = null">关闭</button>
                  </div>
                </div>
                <div v-else style="display: grid; gap: 8px; place-items: center; color: var(--st-text-3); font-size: 12.5px">
                  <Icon icon="lucide:clapperboard" width="24" height="24" />
                  <span>提交运镜提示词或首帧图像后在此预览播放</span>
                </div>
              </div>

              <div v-if="boardVideoAssets.length">
                <div style="font-size: 12px; color: var(--st-text-3); margin-bottom: 10px; display: flex; align-items: center; justify-content: space-between">
                  <span>当前文件夹「{{ activeProjectName }}」生成样片 ({{ boardVideoAssets.length }})</span>
                  <small>点星标可跨夹快速引用</small>
                </div>
                <div class="ka-video-samples-grid">
                  <article v-for="vid in boardVideoAssets" :key="vid.id" class="ka-art-card" style="margin-bottom: 0; cursor: pointer" @click="openGalleryImage(vid)">
                    <button
                      type="button"
                      class="ka-card-star-btn"
                      :class="{ 'is-starred': Boolean(vid.starred) }"
                      :title="vid.starred ? '取消星标常用' : '设为星标常用'"
                      @click.stop="toggleStarAsset(vid)"
                    >
                      <Icon :icon="vid.starred ? 'lucide:star-filled' : 'lucide:star'" width="13" height="13" />
                    </button>
                    <video :src="vid.url" muted loop playsinline preload="auto" style="aspect-ratio: 16 / 9; object-fit: cover" @loadeddata="primeVideoThumb" @mouseenter="($event.target as HTMLVideoElement).play()" @mouseleave="($event.target as HTMLVideoElement).pause()"></video>
                    <div class="ka-card-scrim" aria-hidden="true"></div>
                    <div class="ka-hover-dock" @click.stop>
                      <button type="button" class="ka-dock-btn" title="带入左侧复用该视频提示词" @click="reuseVideoAssetPrompt(vid)">
                        <Icon icon="lucide:sparkles" width="13" height="13" />
                        <span>同款词</span>
                      </button>
                      <span class="ka-dock-sep" aria-hidden="true"></span>
                      <button type="button" class="ka-dock-btn" title="设为参考视频或续拍延长" @click="sendVideoAssetToWorkbench(vid, 'extend')">
                        <Icon icon="lucide:fast-forward" width="13" height="13" />
                        <span>续拍</span>
                      </button>
                      <span class="ka-dock-sep" aria-hidden="true"></span>
                      <button type="button" class="ka-dock-btn" title="作为运镜/动作参考视频" @click="sendVideoAssetToWorkbench(vid, 'generate')">
                        <Icon icon="lucide:video" width="13" height="13" />
                        <span>参考</span>
                      </button>
                      <span class="ka-dock-sep" aria-hidden="true"></span>
                      <a
                        :href="downloadHref(vid.url)"
                        :download="vid.name"
                        class="ka-dock-btn"
                        title="下载视频"
                        @click.prevent.stop="downloadMediaFile(vid.url, vid.name)"
                      >
                        <Icon icon="lucide:download" width="13" height="13" />
                        <span>下载</span>
                      </a>
                    </div>
                  </article>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- ---------- PAGE 4: 提示词集 (Encrypted Server Vault + Chat Skill Billing) ---------- -->
        <section v-else-if="activeView === 'prompts'" key="prompts" class="ka-hub-page">
          <div class="ka-hub-inner">
            <!-- Server-Side Encrypted Prompt Skill AI Bar -->
            <div class="ka-prompt-skill-panel">
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap">
                <div style="display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap">
                  <Icon icon="lucide:lock" width="14" height="14" style="color: var(--st-ok)" />
                  <strong style="font-size: 13px">提示词定制引擎 (klong-prompt-pro)</strong>
                  <span class="ka-pill">服务端加密托管 / 对话密钥计费</span>
                </div>
                <div class="ka-picker-scope-bar">
                  <button type="button" class="ka-scope-pill" :class="{ active: promptSkillMedia === 'image' }" @click="promptSkillMedia = 'image'">生图提示词</button>
                  <button type="button" class="ka-scope-pill" :class="{ active: promptSkillMedia === 'video' }" @click="promptSkillMedia = 'video'">视频运镜词</button>
                </div>
              </div>

              <div style="display: flex; gap: 8px; flex-wrap: wrap">
                <input
                  v-model="promptSkillQuery"
                  type="text"
                  class="ka-input"
                  style="flex: 1; min-width: 240px; height: 36px"
                  placeholder="输入画面想法或镜头创意（例如：3D毛绒盲盒角色三视图 / 仙侠雨夜一镜到底运镜），调用加密词库检索定制…"
                  @keydown.enter.prevent="runPromptVaultSearch"
                />
                <button type="button" class="ka-btn primary" style="height: 36px" :disabled="promptSkillBusy || !promptSkillQuery.trim()" @click="runPromptVaultSearch">
                  <Icon :icon="promptSkillBusy ? 'lucide:loader-circle' : 'lucide:sparkles'" :class="{ spin: promptSkillBusy }" width="13.5" height="13.5" />
                  <span>{{ promptSkillBusy ? '云端检索生成中…' : 'AI 检索生成' }}</span>
                </button>
              </div>

              <div v-if="promptSkillResult" class="ka-prompt-result-box">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; flex-wrap: wrap">
                  <strong style="font-size: 12.5px">{{ promptSkillResult.title || '定制专业提示词' }}</strong>
                  <div style="display: inline-flex; gap: 6px">
                    <button type="button" class="ka-btn sm" @click="copyPrompt(promptSkillResult.prompt)">复制</button>
                    <button v-if="promptSkillMedia === 'video'" type="button" class="ka-btn sm primary" @click="applyCraftedPromptToVideo(promptSkillResult.prompt)">带入生视频</button>
                    <button v-else type="button" class="ka-btn sm primary" @click="applyCraftedPromptToImage(promptSkillResult)">带入生图</button>
                  </div>
                </div>
                <div>{{ promptSkillResult.prompt }}</div>
              </div>
            </div>

            <div class="ka-search-row">
              <div class="ka-search-input-wrap">
                <Icon icon="lucide:search" width="15" height="15" style="color: var(--st-text-3)" />
                <input v-model="filters.keyword" type="search" placeholder="搜索灵感橱窗标题或风格标签…" />
                <button v-if="hasFilters" type="button" class="ka-link" @click="clearFilters">清除</button>
              </div>

              <div style="display: flex; align-items: center; gap: 8px">
                <CustomSelect
                  v-if="categories.length"
                  v-model="filters.category"
                  :options="promptCategoryOptions"
                  variant="field"
                  placeholder="全部分类"
                  search-placeholder="筛选分类…"
                  :min-menu-width="190"
                  style="width: 176px"
                />
              </div>
            </div>

            <div class="ka-chip-row">
              <button type="button" class="ka-filter-pill" :class="{ active: filters.source === 'all' }" @click="browseSource('all')">
                全部 ({{ library.prompt_count.toLocaleString() }})
              </button>
              <button
                v-for="src in library.sources"
                :key="src.id"
                type="button"
                class="ka-filter-pill"
                :class="{ active: filters.source === src.id }"
                @click="browseSource(src.id)"
              >
                <span>{{ sourceShortName(src) }}</span>
                <span style="opacity: 0.65">{{ src.count || 0 }}</span>
              </button>
            </div>

            <div v-if="prompts.length" class="ka-true-masonry">
              <div
                v-for="(col, colIdx) in balancedPromptColumns"
                :key="colIdx"
                class="ka-masonry-col"
              >
                <article v-for="item in col" :key="item.id" class="ka-art-card" @click="openPromptDetail(item)">
                  <template v-if="preview(item)">
                    <div v-if="!isImgLoaded(preview(item))" class="ka-img-shimmer is-prompt-thumb" aria-hidden="true"></div>
                    <img
                      :src="preview(item)"
                      :alt="item.title"
                      referrerpolicy="no-referrer"
                      loading="lazy"
                      class="ka-progressive-img"
                      :class="{ 'is-loaded': isImgLoaded(preview(item)) }"
                      @load="markImgLoaded(preview(item))"
                      @error="onPreviewError(item); markImgLoaded(preview(item))"
                    />
                  </template>
                  <div v-else style="padding: 16px; font-size: 12px; color: var(--st-text-2); line-height: 1.55">
                    {{ (item.prompt || item.prompt_teaser || '云端加密提示词，点击调用密钥解锁同款…').slice(0, 120) }}
                  </div>
                  <div style="padding: 11px 13px; display: flex; align-items: center; justify-content: space-between; gap: 8px">
                    <strong style="font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">{{ item.title }}</strong>
                    <button
                      v-if="promptUnlockEnabled || item.prompt"
                      type="button"
                      class="ka-btn sm"
                      style="height: 25px; padding: 0 10px; font-size: 11px; display: inline-flex; align-items: center; gap: 4px"
                      @click.stop="onPromptCardAction(item)"
                    >
                      <Icon v-if="!item.prompt" icon="lucide:lock" width="11" height="11" />
                      <span>{{ item.prompt ? '做同款' : '解锁同款' }}</span>
                    </button>
                  </div>
                </article>
              </div>
            </div>

            <div ref="loadSentinel" style="text-align: center; padding: 18px 0; font-size: 12px; color: var(--st-text-3)">
              <span v-if="loadingPrompts"><Icon icon="lucide:loader-circle" class="spin" width="14" height="14" /> 正在加载更多提示词…</span>
            </div>
          </div>
        </section>

        <!-- ---------- PAGE 5: 作品归档 (Capsule Media Switcher + Custom Sort Select) ---------- -->
        <section v-else key="gallery" ref="stageScrollEl" class="ka-hub-page">
          <div class="ka-hub-inner">
            <div class="ka-search-row">
              <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap">
                <SegmentedTabs
                  :model-value="galleryMediaType"
                  :options="galleryMediaTabOptions"
                  variant="capsule"
                  size="sm"
                  aria-label="作品筛选"
                  @update:model-value="setGalleryMediaType($event)"
                />

                <SegmentedTabs
                  :model-value="galleryArchive"
                  :options="galleryArchiveTabOptions"
                  variant="capsule"
                  size="sm"
                  aria-label="归档状态筛选"
                  @update:model-value="setGalleryArchive($event)"
                />

                <div class="ka-search-input-wrap" style="height: 36px; min-width: 220px">
                  <Icon icon="lucide:search" width="14" height="14" style="color: var(--st-text-3)" />
                  <input v-model="galleryKeyword" type="search" placeholder="搜索文件名或模型…" />
                </div>

                <CustomSelect
                  v-model="galleryProjectFilter"
                  :options="galleryProjectFilterOptions"
                  variant="compact"
                  :searchable="false"
                  :min-menu-width="160"
                  @update:model-value="resetGallery(1)"
                />

                <CustomSelect
                  v-model="gallerySort"
                  :options="gallerySortOptions"
                  variant="compact"
                  :searchable="false"
                  :min-menu-width="150"
                  @update:model-value="resetGallery(1)"
                />
              </div>

              <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
                <button type="button" class="ka-btn sm" @click="toggleGalleryPage">{{ galleryPageSelected ? '取消全选' : '全选本页' }}</button>
                <button v-if="gallerySelectionCount" type="button" class="ka-btn sm primary" :disabled="galleryActionBusy" @click="downloadGalleryArchive">打包 ZIP ({{ gallerySelectionCount }})</button>
                <button v-if="gallerySelectionCount" type="button" class="ka-btn sm danger" :disabled="galleryActionBusy" @click="runGalleryAction('delete')">删除 ({{ gallerySelectionCount }})</button>
                <button v-if="runtimeMode === 'local'" type="button" class="ka-btn sm" @click="openStorageFolder">打开目录</button>
              </div>
            </div>

            <div v-if="galleryItems.length" class="ka-gallery-grid">
              <article v-for="item in galleryItems" :key="item.id" class="ka-art-card" style="margin-bottom: 0">
                <div style="aspect-ratio: 4 / 3; overflow: hidden; background: var(--st-inset); position: relative; cursor: pointer" @click="openGalleryImage(item)">
                  <button
                    type="button"
                    class="ka-gallery-check"
                    :class="{ checked: isGallerySelected(item.id) }"
                    @click.stop="toggleGalleryItem(item.id)"
                  >
                    <Icon v-if="isGallerySelected(item.id)" icon="lucide:check" width="13" height="13" />
                  </button>
                  <button
                    type="button"
                    class="ka-card-star-btn"
                    :class="{ 'is-starred': Boolean(item.starred) }"
                    :title="item.starred ? '取消星标常用' : '设为星标常用'"
                    @click.stop="toggleStarAsset(item)"
                  >
                    <Icon :icon="item.starred ? 'lucide:star-filled' : 'lucide:star'" width="13" height="13" />
                  </button>
                  <video v-if="item.media_type === 'video'" :src="item.url" muted loop playsinline preload="auto" style="width: 100%; height: 100%; object-fit: cover" @loadeddata="primeVideoThumb" @mouseenter="($event.target as HTMLVideoElement).play()" @mouseleave="($event.target as HTMLVideoElement).pause()"></video>
                  <img v-else :src="item.url" :alt="item.name" loading="lazy" style="width: 100%; height: 100%; object-fit: cover" />
                </div>
                <div style="padding: 11px 13px; display: flex; align-items: center; justify-content: space-between; gap: 6px">
                  <span style="font-size: 12px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">{{ item.name }}</span>
                  <div v-if="item.media_type !== 'video'" style="display: flex; gap: 4px; flex-shrink: 0">
                    <button
                      v-if="(item as any).archived_at"
                      type="button"
                      class="ka-btn sm"
                      style="height: 24px; padding: 0 9px; font-size: 11px"
                      title="退回画作舞台"
                      @click="archiveAssets([item], false)"
                    >退回舞台</button>
                    <button
                      v-else
                      type="button"
                      class="ka-btn sm"
                      style="height: 24px; padding: 0 9px; font-size: 11px"
                      title="归档到作品归档"
                      @click="archiveAssets([item], true)"
                    >归档</button>
                    <button type="button" class="ka-btn sm" style="height: 24px; padding: 0 9px; font-size: 11px" @click="sendAssetToImage(item)">改图</button>
                    <button v-if="videoEnabled" type="button" class="ka-btn sm" style="height: 24px; padding: 0 9px; font-size: 11px" @click="sendAssetToVideo(item)">转视频</button>
                  </div>
                  <span v-else class="ka-pill">MP4</span>
                </div>
              </article>
            </div>

            <div v-else-if="!loadingGallery" style="padding: 64px 20px; text-align: center; color: var(--st-text-3); font-size: 13px">
              当前暂无归档作品
            </div>

            <div v-if="galleryPageCount > 1" style="display: flex; justify-content: center; align-items: center; gap: 8px; margin-top: 12px">
              <button type="button" class="ka-btn sm" :disabled="galleryPage <= 1" @click="goGalleryPage(galleryPage - 1)">上一页</button>
              <span class="ka-pill">{{ galleryPage }} / {{ galleryPageCount }}</span>
              <button type="button" class="ka-btn sm" :disabled="galleryPage >= galleryPageCount" @click="goGalleryPage(galleryPage + 1)">下一页</button>
            </div>
          </div>
        </section>
      </Transition>
    </main>

    <!-- Native Mobile Fixed Bottom Tab Bar (<= 768px) -->
    <nav class="ka-mobile-tabbar" aria-label="移动端主导航">
      <button
        v-for="item in mobileNavItems"
        :key="item.value"
        type="button"
        class="ka-mobile-tab"
        :class="{ active: activeView === item.value }"
        @click="switchView(item.value)"
      >
        <Icon :icon="item.icon" width="19" height="19" />
        <span>{{ item.shortLabel }}</span>
      </button>
    </nav>

    <!-- ==================== MODALS ==================== -->
    <SettingsModal
      :open="connectionOpen"
      :section="settingsSection"
      :runtime-mode="runtimeMode"
      :connections="connections"
      :editing-connection-id="editingConnectionId"
      :editing-connection="editingConnection"
      :connection-form="connectionForm"
      :testing-connection="testingConnection"
      :saving-connection="savingConnection"
      :synced-counts="syncedCounts"
      :storage-status="storageStatus"
      :storage-draft-path="storageDraftPath"
      :storage-busy="storageBusy"
      :request-timeout="requestTimeout"
      :network-retries="networkRetries"
      :format-bytes-fn="formatBytes"
      @close="closeConnection"
      @update:section="settingsSection = $event"
      @new-connection="startNewConnection"
      @select-connection="selectConnectionEditor"
      @delete-connection="deleteConnection"
      @update-form="Object.assign(connectionForm, $event)"
      @test-connection="testConnection"
      @save-connection="saveConnection"
      @update:storage-draft-path="storageDraftPath = $event"
      @pick-folder="chooseStorageFolder"
      @open-folder="openStorageFolder"
      @reset-folder="resetStorageFolder"
      @save-folder="saveStorageFolder"
      @persist-browser="persistBrowserStorage"
      @clear-browser="clearBrowserWorkspace"
      @update:request-timeout="setRequestTimeout($event)"
      @update:network-retries="setNetworkRetries($event)"
    />

    <CanvasComposerModal
      :open="canvasComposerOpen"
      :active-project-id="activeProjectId"
      :folders="projectFolders"
      :assets="allMediaAssets"
      :initial-assets="canvasInitialAssets"
      :initial-ratio="canvasInitialRatio"
      @close="canvasComposerOpen = false"
      @apply-image="onCanvasApplyToImage"
      @apply-video="onCanvasApplyToVideo"
      @save-gallery="onCanvasSaveGallery"
    />

    <!-- Lightbox Media Viewer -->
    <Transition name="ka-dialog">
      <div v-if="selectedImage" class="ka-backdrop" @mousedown.self="closeImageViewer">
        <section class="ka-lightbox" role="dialog" aria-modal="true" aria-label="检视作品">
          <div class="ka-lightbox-stage">
            <video v-if="selectedImage.media_type === 'video'" :src="selectedImage.url" controls autoplay loop></video>
            <img v-else :src="selectedImage.url" :alt="selectedImage.name" referrerpolicy="no-referrer" />
          </div>

          <aside class="ka-lightbox-aside">
            <div class="ka-lightbox-head">
              <strong>{{ selectedImage.name }}</strong>
              <button type="button" class="ka-icon-btn" style="width: 28px; height: 28px; flex-shrink: 0" @click="closeImageViewer"><Icon icon="lucide:x" width="15" height="15" /></button>
            </div>

            <div v-if="selectedImage.model || pixelDimensions(selectedImage) || selectedImage.bytes" class="ka-lightbox-meta">
              <span v-if="selectedImage.model" class="ka-pill">{{ selectedImage.model }}</span>
              <span v-if="pixelDimensions(selectedImage)" class="ka-pill">{{ pixelDimensions(selectedImage) }}</span>
              <span v-if="selectedImage.bytes" class="ka-pill">{{ formatBytes(selectedImage.bytes) }}</span>
            </div>

            <div v-if="selectedImage.prompt" class="ka-lightbox-prompt-field">
              <div class="ka-label">
                <span>提示词</span>
                <div style="display: inline-flex; align-items: center; gap: 10px">
                  <button
                    v-if="selectedImage.media_type !== 'video'"
                    type="button"
                    class="ka-link"
                    @click="fillOnlyPromptFromViewer"
                  >
                    填入工作台
                  </button>
                  <button type="button" class="ka-link" @click="copyPrompt(selectedImage.prompt)">复制</button>
                </div>
              </div>
              <div
                class="ka-lightbox-prompt-box"
                :class="{ 'is-code': selectedPromptView.isStructured }"
                v-html="selectedPromptView.html"
              ></div>
            </div>

            <div v-else-if="imageViewerSource === 'prompt' && promptUnlockEnabled" class="ka-field">
              <div class="ka-label">
                <span>原卡提示词</span>
                <span class="ka-pill">按密钥对话计费</span>
              </div>
              <div style="padding: 11px 12px; border-radius: 10px; background: var(--st-inset); border: 1px solid var(--st-border); font-size: 12px; color: var(--st-text-2); line-height: 1.55">
                {{ (selectedImage as any).prompt_teaser || '该灵感卡片的完整提示词加密托管于服务端，点击下方按钮即可通过当前 API 密钥解锁或按你的想法定制同款提示词。' }}
              </div>
            </div>

            <div v-if="imageViewerSource === 'prompt' && promptUnlockEnabled" class="ka-field">
              <div class="ka-label">
                <span>AI 同款主体/细节改写（选填）</span>
              </div>
              <input
                v-model="promptViewerTwist"
                type="text"
                class="ka-input"
                placeholder="留空直接解锁原卡提示词；或输入如：把主角换成戴眼镜的角色…"
                @keydown.enter.prevent="unlockOrAdaptViewerPrompt"
              />
            </div>

            <div v-if="selectedImage.references?.length" class="ka-field">
              <div class="ka-label">
                <span>原始参考图 ({{ selectedImage.references.length }})</span>
                <button type="button" class="ka-link" @click="reuseArtworkRecipe(selectedImage, true)">一键复用词+参考图</button>
              </div>
              <div class="ka-ref-grid">
                <div
                  v-for="refItem in selectedImage.references"
                  :key="refItem.id"
                  class="ka-ref-tile"
                  style="width: 52px; height: 52px; cursor: pointer"
                  :title="`点击单独追加「${refItem.name}」为参考图`"
                  @click="sendAssetToImage({ id: refItem.id, name: refItem.name, url: refItem.url }, { append: true, syncPrompt: false })"
                >
                  <img :src="refItem.url" :alt="refItem.name" />
                </div>
              </div>
            </div>

            <div class="ka-lightbox-foot">
              <template v-if="selectedImage.media_type !== 'video'">
                <template v-if="imageViewerSource === 'gallery'">
                  <button
                    v-if="selectedImage.references?.length || selectedImage.prompt"
                    type="button"
                    class="ka-btn primary"
                    @click="reuseArtworkRecipe(selectedImage, true)"
                  >
                    <Icon icon="lucide:wand-sparkles" width="14" height="14" />
                    <span>{{ selectedImage.references?.length ? `复用提示词 + 原参考图 (${selectedImage.references.length})` : '复用提示词与参数' }}</span>
                  </button>
                  <div style="display: flex; gap: 8px; flex-wrap: wrap">
                    <button type="button" class="ka-btn" style="flex: 1" @click="sendAssetToImage(selectedImage, { append: false, syncPrompt: true })">
                      <Icon icon="lucide:image-plus" width="14" height="14" />设为参考图
                    </button>
                    <button
                      v-if="inputImages.length > 0 && inputImages.length < MAX_INPUT_IMAGES"
                      type="button"
                      class="ka-btn"
                      style="flex: 1"
                      @click="sendAssetToImage(selectedImage, { append: true, syncPrompt: false })"
                    >
                      <Icon icon="lucide:plus" width="14" height="14" />追加参考
                    </button>
                    <button v-if="videoEnabled" type="button" class="ka-btn" style="flex: 1" @click="sendAssetToVideo(selectedImage)">
                      <Icon icon="lucide:clapperboard" width="14" height="14" />首帧转视频
                    </button>
                    <button type="button" class="ka-btn" style="flex: 1" @click="openCanvasForAsset(selectedImage); closeImageViewer()">
                      <Icon icon="lucide:paintbrush" width="14" height="14" />画布精修
                    </button>
                  </div>
                </template>
                <template v-else>
                  <button
                    v-if="promptUnlockEnabled && (!selectedImage.prompt || promptViewerTwist.trim())"
                    type="button"
                    class="ka-btn primary"
                    :disabled="promptUnlockBusy"
                    @click="unlockOrAdaptViewerPrompt"
                  >
                    <Icon :icon="promptUnlockBusy ? 'lucide:loader-circle' : 'lucide:lock'" :class="{ spin: promptUnlockBusy }" width="14" height="14" />
                    <span>{{ promptUnlockBusy ? '正在调用密钥解锁生成…' : (promptViewerTwist.trim() ? '调用密钥 AI 改写同款提示词' : '调用密钥解锁完整提示词') }}</span>
                  </button>
                  <button
                    v-if="selectedImage.prompt"
                    type="button"
                    class="ka-btn"
                    :class="{ primary: !promptViewerTwist.trim() }"
                    @click="applyPromptFromViewer()"
                  >
                    <Icon icon="lucide:sparkles" width="14" height="14" />带入提示词与参考图做同款
                  </button>
                </template>
              </template>
              <template v-else-if="imageViewerSource === 'gallery'">
                <button type="button" class="ka-btn primary" @click="sendVideoAssetToWorkbench(selectedImage, 'extend')">
                  <Icon icon="lucide:fast-forward" width="14" height="14" />
                  <span>续拍延长此视频 (Seedance)</span>
                </button>
                <div style="display: flex; gap: 8px; flex-wrap: wrap">
                  <button type="button" class="ka-btn" style="flex: 1" @click="sendVideoAssetToWorkbench(selectedImage, 'edit')">
                    <Icon icon="lucide:film" width="14" height="14" />视频编辑
                  </button>
                  <button type="button" class="ka-btn" style="flex: 1" @click="sendVideoAssetToWorkbench(selectedImage, 'generate')">
                    <Icon icon="lucide:video" width="14" height="14" />设为参考视频
                  </button>
                  <button v-if="selectedImage.prompt" type="button" class="ka-btn" style="flex: 1" @click="reuseVideoAssetPrompt(selectedImage); closeImageViewer(); void switchView('video')">
                    <Icon icon="lucide:sparkles" width="14" height="14" />复用提示词
                  </button>
                </div>
              </template>
              <div v-if="imageViewerSource === 'gallery'" style="display: flex; gap: 8px">
                <a
                  :href="viewerDownloadUrl"
                  :download="selectedImage.name"
                  class="ka-btn"
                  :class="{ primary: !selectedImage.prompt && !selectedImage.references?.length }"
                  style="flex: 1"
                  @click.prevent.stop="downloadMediaFile(selectedImage.url, selectedImage.name)"
                >
                  <Icon icon="lucide:download" width="14" height="14" />下载原文件
                </a>
                <button type="button" class="ka-btn danger" title="删除作品" @click="runGalleryAction('delete', selectedImage.id)">
                  <Icon icon="lucide:trash-2" width="14" height="14" />删除
                </button>
              </div>
            </div>
          </aside>
        </section>
      </div>
    </Transition>

    <!-- Native CLI Agent Setup & One-Click Send-to-AI Auto-Config Modal -->
    <Transition name="ka-dialog">
      <div v-if="agentSetupOpen" class="ka-backdrop" @mousedown.self="agentSetupOpen = false">
        <section class="ka-modal ka-modal-compact" role="dialog" aria-modal="true" aria-label="本地智能体连接与 AI 自动配置">
          <header class="ka-modal-head">
            <div style="display: flex; align-items: center; gap: 8px">
              <strong style="font-size: 15px">本地智能体连接与 AI 自动配置</strong>
              <span v-if="selectedSetupRuntime" class="ka-pill" :class="{ ok: selectedSetupRuntime.available }">
                {{ selectedSetupRuntime.available ? '已就绪' : (selectedSetupRuntime.badge || '待连接') }}
              </span>
            </div>
            <button type="button" class="ka-icon-btn" @click="agentSetupOpen = false">
              <Icon icon="lucide:x" width="15" height="15" />
            </button>
          </header>

          <div class="ka-modal-tabs-wrap">
            <SegmentedTabs
              :model-value="agentSetupTab"
              :options="agentSetupTabOptions"
              full-width
              @update:model-value="onSwitchAgentSetupTab($event)"
            />
          </div>

          <form class="ka-modal-main" @submit.prevent="saveAndDetectCliEngine">
            <!-- Security & High-Privilege Boundary Warning -->
            <div class="ka-security-notice" role="note">
              <div class="ka-security-notice-head">
                <Icon icon="lucide:shield-alert" width="14.5" height="14.5" style="flex-shrink: 0" />
                <strong>本地部署高权限与安全边界提醒</strong>
              </div>
              <ul class="ka-security-notice-list">
                <li><strong>日常创作免本地部署</strong>：仅需对话、生图与生成视频时，直接使用云端网页版即可（浏览器沙盒隔离，零本机权限）。</li>
                <li><strong>本机终端高权限</strong>：本地 Python 版会直接调用你电脑上的 <code>Codex / Claude Code / Antigravity</code> CLI，具备读写本地输出目录、执行脚本及复用本机登录凭证的权限。</li>
                <li><strong>严禁暴露至公网</strong>：本地版已锁定 <code>127.0.0.1</code> 本机回环自用，<strong>切勿通过内网穿透或反向代理对外开放</strong>；远程服务器部署请一律使用无宿主机权限的 Docker 容器版。</li>
              </ul>
            </div>

            <!-- Featured Card: One-Click Copy Prompt to Send to AI -->
            <div class="ka-ai-setup-card">
              <div class="ka-ai-setup-head">
                <div class="ka-ai-setup-title">
                  <Icon icon="lucide:wand-sparkles" width="15" height="15" />
                  <span>一键复制受控提示词，发给本机 AI 按需配置</span>
                </div>
                <button
                  type="button"
                  class="ka-btn sm primary"
                  @click="copyAiSetupPrompt"
                >
                  <Icon :icon="copiedSetupPrompt ? 'lucide:check' : 'lucide:copy'" width="13" height="13" />
                  <span>{{ copiedSetupPrompt ? '已复制！去粘贴发给 AI' : '复制受控配置文案' }}</span>
                </button>
              </div>
              <p class="ka-ai-setup-desc">
                {{
                  runtimeMode === 'browser'
                    ? '下方提示词已内置「先列清单确认、禁用 sudo 提权、锁死 127.0.0.1 回环」三重约束。若你确认要在个人电脑联动本机 CLI，可复制发给本地 AI 助手按需执行：'
                    : '下方提示词已内置「先列清单确认、禁用 sudo 提权、工作目录隔离」安全约束。可粘贴发给本机 Antigravity、Codex 或 Claude Code 按确认流程挂载 Skill：'
                }}
              </p>
              <pre class="ka-ai-setup-pre">{{ currentSetupPromptText }}</pre>
            </div>

            <!-- Overview Tab: All Local Engines Status -->
            <div v-if="agentSetupTab === 'all'" class="ka-setup-runtime-list">
              <div
                v-for="rt in localCliRuntimes"
                :key="rt.id"
                class="ka-setup-runtime-row"
              >
                <div style="display: flex; flex-direction: column; gap: 3px; min-width: 0">
                  <div style="display: flex; align-items: center; gap: 7px">
                    <strong style="font-size: 13px">{{ rt.name }}</strong>
                    <span class="ka-pill" :class="{ ok: rt.available }">
                      {{ rt.available ? '已就绪' : (rt.badge || '待连接') }}
                    </span>
                    <span v-if="rt.available && rt.default_model" style="font-size: 11.5px; color: var(--st-text-3); font-family: ui-monospace, SFMono-Regular, Menlo, monospace">
                      默认 {{ rt.default_model }}
                    </span>
                  </div>
                  <span style="font-size: 11.5px; color: var(--st-text-3)">
                    {{ rt.available ? '支持工作台内直接切换模型与思考档位' : '复制上方文案发给 AI，或切到对应标签一键安装' }}
                  </span>
                </div>
                <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0">
                  <button
                    v-if="rt.available && agentEngine !== rt.id"
                    type="button"
                    class="ka-btn sm primary"
                    @click="onPickAgentEngine(String(rt.id)); agentSetupOpen = false"
                  >
                    切换使用
                  </button>
                  <button
                    type="button"
                    class="ka-btn sm"
                    @click="onSwitchAgentSetupTab(rt.id as AgentSetupTabId)"
                  >
                    {{ rt.available ? '路径设置' : '单独配置' }}
                  </button>
                </div>
              </div>
            </div>

            <!-- Specific Engine Tab: Desktop Note + Custom Path / Auto Install -->
            <template v-else-if="selectedSetupRuntime">
              <div
                v-if="selectedSetupRuntime.desktop_note"
                style="padding: 10px 13px; border-radius: 12px; background: var(--st-inset); border: 1px solid var(--st-border); font-size: 12px; color: var(--st-text-2); line-height: 1.6"
              >
                {{ selectedSetupRuntime.desktop_note }}
              </div>

              <div v-if="runtimeMode === 'local'" class="ka-field">
                <label class="ka-label">
                  <span>自定义可执行文件路径</span>
                  <small style="font-weight: 400; color: var(--st-text-3)">可选，安装在非标准目录时填写</small>
                </label>
                <input
                  v-model="cliCustomPathDraft"
                  class="ka-input"
                  :placeholder="`例如 ~/.local/bin/${selectedSetupRuntime.id === 'claude' ? 'claude' : selectedSetupRuntime.id}`"
                />
              </div>
            </template>

            <div class="ka-modal-foot" style="justify-content: flex-end; flex-wrap: wrap">
              <button type="button" class="ka-btn" :disabled="probingCliRuntimes || installingCliRuntime" @click="agentSetupOpen = false">关闭</button>
              <template v-if="runtimeMode === 'local' && agentSetupTab === 'all'">
                <button
                  type="button"
                  class="ka-btn primary"
                  :disabled="probingCliRuntimes"
                  @click="refreshAllCliRuntimes"
                >
                  <Icon :icon="probingCliRuntimes ? 'lucide:loader-circle' : 'lucide:refresh-cw'" :class="{ spin: probingCliRuntimes }" width="13" height="13" />
                  <span>{{ probingCliRuntimes ? '正在检测…' : '重新检测全部智能体' }}</span>
                </button>
              </template>
              <template v-else-if="runtimeMode === 'local' && selectedSetupRuntime">
                <button
                  type="submit"
                  class="ka-btn"
                  :class="{ primary: selectedSetupRuntime.available && !cliCustomPathDraft.trim() }"
                  :disabled="probingCliRuntimes || installingCliRuntime"
                >
                  <Icon :icon="probingCliRuntimes ? 'lucide:loader-circle' : 'lucide:refresh-cw'" :class="{ spin: probingCliRuntimes }" width="13" height="13" />
                  <span>{{ probingCliRuntimes ? '正在检测…' : (cliCustomPathDraft.trim() ? '保存路径并重测' : '重新检测') }}</span>
                </button>
                <button
                  v-if="!selectedSetupRuntime.available && selectedSetupRuntime.can_auto_install"
                  type="button"
                  class="ka-btn primary"
                  :disabled="installingCliRuntime || probingCliRuntimes"
                  @click="installAndConnectCliEngine"
                >
                  <Icon :icon="installingCliRuntime ? 'lucide:loader-circle' : 'lucide:download'" :class="{ spin: installingCliRuntime }" width="14" height="14" />
                  <span>{{ installingCliRuntime ? '正在自动安装桥接器…' : '工作台直接自动安装' }}</span>
                </button>
                <button
                  v-else-if="selectedSetupRuntime.available && agentEngine !== selectedSetupRuntime.id"
                  type="button"
                  class="ka-btn primary"
                  @click="onPickAgentEngine(String(selectedSetupRuntime.id)); agentSetupOpen = false"
                >
                  <span>切换至 {{ selectedSetupRuntime.name }}</span>
                </button>
              </template>
            </div>
          </form>
        </section>
      </div>
    </Transition>

    <!-- Confirmation Dialog -->
    <Transition name="ka-dialog">
      <div v-if="confirmation" class="ka-backdrop" @mousedown.self="resolveConfirmation(false)">
        <section class="ka-modal" style="width: min(400px, 92vw); height: auto; padding: 22px; gap: 14px" role="alertdialog" aria-modal="true">
          <strong style="font-size: 15px">{{ confirmation.title }}</strong>
          <p style="margin: 0; font-size: 13px; color: var(--st-text-2); line-height: 1.6">{{ confirmation.message }}</p>
          <div style="display: flex; justify-content: flex-end; gap: 8px">
            <button type="button" class="ka-btn" @click="resolveConfirmation(false)">{{ confirmation.cancelLabel }}</button>
            <button type="button" class="ka-btn" :class="confirmation.tone === 'danger' ? 'danger' : 'primary'" @click="resolveConfirmation(true)">{{ confirmation.confirmLabel }}</button>
          </div>
        </section>
      </div>
    </Transition>

    <!-- Unified Sonner-Style Toaster -->
    <TransitionGroup name="ka-toast" tag="div" class="ka-toaster" aria-live="polite">
      <div
        v-for="item in toasts"
        :key="item.id"
        class="ka-toast-item"
        :class="`tone-${item.type}`"
        role="status"
        @click="removeToast(item.id)"
      >
        <Icon
          :icon="item.type === 'success' ? 'lucide:circle-check' : item.type === 'warning' ? 'lucide:triangle-alert' : item.type === 'error' ? 'lucide:circle-x' : 'lucide:info'"
          width="16"
          height="16"
          class="ka-toast-icon"
        />
        <span class="ka-toast-text">{{ item.message }}</span>
      </div>
    </TransitionGroup>
  </div>
</template>

<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import AgentInspector, { type InspectorEntry } from './components/AgentInspector.vue'
import CanvasComposerModal from './components/CanvasComposerModal.vue'
import CustomSelect, { type SelectOption } from './components/CustomSelect.vue'
import ProjectFolderPopover, { type ProjectFolderItem } from './components/ProjectFolderPopover.vue'
import PromptMentionPopover, { type MentionAssetItem } from './components/PromptMentionPopover.vue'
import SegmentedTabs, { type TabOption } from './components/SegmentedTabs.vue'
import SettingsModal from './components/SettingsModal.vue'
import StageHistoryPopover, { type HistoryRecordItem } from './components/StageHistoryPopover.vue'
import {
  getCatalogModel,
  imageModelProtocol,
  isExactImageModel,
  isGptImage26Model,
  isGptImageModel,
  isNanoBananaModel,
  modelQualityOptions,
  normalizeNanoBananaSize,
  updateDynamicModelCatalog,
  videoModelSpec,
  type CatalogModelEntry,
  classifyModelKind,
} from './imageModels'
import {
  IMAGE_RATIOS,
  IMAGE_RESOLUTIONS,
  IMAGE_SIZE_PRESETS,
  constrainImageSizeValue,
  geminiImageSizePixels,
  imageSizeLabel,
  imageSizePreset,
  type ImageRatio,
  type ImageResolution,
} from './imageSizes'
import {
  createStudioRuntime,
  deriveSmartJobTitle,
  registerEphemeralMediaBlob,
  releaseEphemeralMediaRefs,
  type RuntimeMode,
  type StudioRuntime,
} from './studioRuntime'
import { extractActiveThinkingHeadline, renderMarkdownHtml, renderPromptPreviewHtml, renderThinkingHtml } from './markdown'
import {
  estimateImageJobCost,
  estimateVideoJobCost,
  type CostEstimateResult,
  type SitePricingCatalog,
} from './pricingEstimator'
import { videoEnabled, promptUnlockEnabled, promptGalleryEnabled, localCliEnabled, presetModels, defaultImageModel } from './runtimeConfig'
import { mediaFetchUrl, mediaProxyUrl } from './mediaProxy'

type ToastTone = 'success' | 'info' | 'warning' | 'error'
type ToastEntry = { id: string; type: ToastTone; message: string }
type Prompt = {
  id: string
  title: string
  prompt: string
  prompt_teaser?: string
  locked?: boolean
  preview?: string
  category?: string
  sub_category?: string
  source_id?: string
  source_name?: string
  image_model?: string
}

type Job = Record<string, any>
type SavedReferenceItem = { id: string; name: string; url: string }
type JobSummary = {
  id: string
  media_type?: 'image' | 'video'
  project_id?: string
  name: string
  status: string
  created_at: string
  updated_at?: string
  model: string
  prompt?: string
  full_prompt?: string
  submitted_aspect_ratio?: string
  submitted_image_size?: string
  reference_count?: number
  count: number
  concurrency: number
  succeeded?: number
  failed?: number
  thumbnail_url?: string
  video_url?: string
  error?: string
}

type GalleryItem = {
  id: string
  media_type?: 'image' | 'video'
  project_id?: string
  starred?: boolean
  prompt_teaser?: string
  locked?: boolean
  name: string
  bytes: number
  created_at: string
  url: string
  remote_url?: string
  prompt?: string
  model?: string
  size?: string
  aspect_ratio?: string
  submitted_aspect_ratio?: string
  submitted_image_size?: string
  references?: SavedReferenceItem[]
  reference_count?: number
  job_id?: string
  width?: number
  height?: number
}

type ConnectionProfile = {
  id: string
  name: string
  base_url: string
  default_model: string
  models: string[]
  video_models?: string[]
  chat_models?: string[]
  all_models?: string[]
  detected_groups?: string[]
  m2a_protocol?: boolean
  key_configured: boolean
  key_source: 'environment' | 'secure_storage' | 'session' | 'browser' | 'none'
  key_hint: string
  persistent_secret_storage: boolean
  readonly: boolean
  is_preset?: boolean
}

type SettingsTab = 'connections' | 'storage'
type WorkspaceView = 'agent' | 'create' | 'video' | 'prompts' | 'gallery'
type ColorTheme = 'light' | 'dark'
type ReferenceImage = { id: string; file: File; previewUrl: string; name?: string }
type ConfirmationOptions = {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'neutral' | 'danger'
}

const PAGE_SIZE = 28
const MAX_INPUT_IMAGES = 16
const MAX_INPUT_BYTES = 30 * 1024 * 1024
const MAX_VIDEO_REF_BYTES = 256 * 1024 * 1024
const MAX_AUDIO_REF_BYTES = 30 * 1024 * 1024
const MAX_TOTAL_UPLOAD_BYTES = 480 * 1024 * 1024
const INPUT_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const themeStorageKey = 'klong-studio-theme-v2'
const sidebarStorageKey = 'klong-studio-agent-sidebar-v1'
const approvalStorageKey = 'klong-studio-agent-approval-v1'

const token = document.querySelector<HTMLMetaElement>('meta[name="klong-token"]')?.content || ''
const runtimeMode = ref<RuntimeMode>('local')
let studioRuntime: StudioRuntime | null = null
let runtimePromise: Promise<StudioRuntime> | null = null

const colorTheme = ref<ColorTheme>(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark')
document.documentElement.dataset.theme = colorTheme.value

const activeView = ref<WorkspaceView>('agent')
const stageScrollEl = ref<HTMLElement | null>(null)
const agentScrollEl = ref<HTMLElement | null>(null)
const agentInputEl = ref<HTMLTextAreaElement | null>(null)
const agentFileInput = ref<HTMLInputElement | null>(null)
const imageFileInput = ref<HTMLInputElement | null>(null)
const maskFileInput = ref<HTMLInputElement | null>(null)
const videoFileInput = ref<HTMLInputElement | null>(null)
const videoLastFrameInput = ref<HTMLInputElement | null>(null)
const videoRefVideoInput = ref<HTMLInputElement | null>(null)
const videoRefAudioInput = ref<HTMLInputElement | null>(null)
const imageMentionEl = ref<InstanceType<typeof PromptMentionPopover> | null>(null)
const videoMentionEl = ref<InstanceType<typeof PromptMentionPopover> | null>(null)
const pendingImageMentionOffset = ref<number | null>(null)
const pendingVideoMention = ref<{ modality: 'image' | 'video' | 'audio'; offset: number } | null>(null)
const highlightedAssetKey = ref('')
let highlightAssetTimer: ReturnType<typeof setTimeout> | null = null
const dragSortState = reactive<{ kind: '' | 'image' | 'vimg' | 'vclip'; fromIdx: number }>({ kind: '', fromIdx: -1 })
const dragSortOverKey = ref('')
const agentAssetPickerOpen = ref(false)
const agentDragOver = ref(false)
const uploadingAgentImage = ref(false)
const uploadedAgentAssets = reactive<Record<string, Record<string, any>>>({})
const imageAssetPickerOpen = ref(false)
const videoAssetPickerOpen = ref(false)
const videoVideoAssetPickerOpen = ref(false)
const videoImageUrlOpen = ref(false)
const videoVideoUrlOpen = ref(false)
const videoAudioUrlOpen = ref(false)

const initialSidebarOpen = (() => {
  try {
    const saved = window.localStorage.getItem(sidebarStorageKey)
    if (saved === '0') return false
    if (saved === '1') return true
  } catch {}
  return typeof window !== 'undefined' ? window.innerWidth > 900 : true
})()
const agentSidebarOpen = ref<boolean>(initialSidebarOpen)
const initialApprovalMode = (() => {
  try {
    return window.localStorage.getItem(approvalStorageKey) === 'auto' ? 'auto' : 'manual'
  } catch {
    return 'manual'
  }
})()
const agentApprovalMode = ref<'manual' | 'auto'>(initialApprovalMode)
const approvingToolCall = ref<boolean>(false)
const agentInspectorOpen = ref<boolean>(false)
const agentInspectorIndex = ref<number>(0)
const rerunningInspectorJob = ref<boolean>(false)
const thinkExpandedMap = reactive<Record<string, boolean>>({})
const mobileStudioPane = ref<'controls' | 'stage'>('controls')

const heroDesc = computed(() => (
  videoEnabled
    ? '支持实时联网检索、网页正文读取、内置词库参考，或一句话直接调用生图与视频模型创作。'
    : '支持实时联网检索、网页正文读取、内置词库参考，或一句话直接调用生图模型创作。'
))
const headerNavOptions = computed<TabOption<WorkspaceView>[]>(() => [
  { value: 'agent', label: 'Agent', icon: 'lucide:sparkles' },
  { value: 'create', label: '图片', icon: 'lucide:image' },
  ...(videoEnabled ? [{ value: 'video' as WorkspaceView, label: '视频', icon: 'lucide:clapperboard' }] : []),
  ...(promptGalleryEnabled ? [{ value: 'prompts' as WorkspaceView, label: '提示词集', icon: 'lucide:book-open' }] : []),
  { value: 'gallery', label: '作品归档', icon: 'lucide:layers' },
])

const mobileNavItems = computed<Array<{ value: WorkspaceView; shortLabel: string; icon: string }>>(() => [
  { value: 'agent', shortLabel: 'Agent', icon: 'lucide:sparkles' },
  { value: 'create', shortLabel: '图片', icon: 'lucide:image' },
  ...(videoEnabled ? [{ value: 'video' as WorkspaceView, shortLabel: '视频', icon: 'lucide:clapperboard' }] : []),
  ...(promptGalleryEnabled ? [{ value: 'prompts' as WorkspaceView, shortLabel: '提示词', icon: 'lucide:book-open' }] : []),
  { value: 'gallery', shortLabel: '归档', icon: 'lucide:layers' },
])

const mobileHeaderTitle = computed(() => {
  if (activeView.value === 'agent') {
    return activeAgentSession.value?.title || 'aikunAI Agent'
  }
  if (activeView.value === 'create') return '图片创作'
  if (activeView.value === 'video') return '视频创作'
  if (activeView.value === 'prompts') return '提示词集'
  return '作品归档'
})

const imageMobilePaneOptions = computed<TabOption<'controls' | 'stage'>[]>(() => [
  { value: 'controls', label: '创作配置', icon: 'lucide:sliders-horizontal' },
  {
    value: 'stage',
    label: job.value
      ? `生成结果 (${job.value.result?.images?.length || job.value.count || 1})`
      : `画作舞台${boardImageAssets.value.length ? ` (${boardImageAssets.value.length})` : ''}`,
    icon: 'lucide:image',
    dot: submitting.value,
  },
])

const videoMobilePaneOptions = computed<TabOption<'controls' | 'stage'>[]>(() => [
  { value: 'controls', label: '运镜配置', icon: 'lucide:sliders-horizontal' },
  {
    value: 'stage',
    label: videoJob.value
      ? '当前成片'
      : `放映舞台${boardVideoAssets.value.length ? ` (${boardVideoAssets.value.length})` : ''}`,
    icon: 'lucide:clapperboard',
    dot: videoSubmitting.value,
  },
])

const officialImageRatios = IMAGE_RATIOS.slice(1) as Exclude<ImageRatio, 'auto'>[]
const imageResolutionTabOptions: TabOption<ImageResolution>[] = IMAGE_RESOLUTIONS.map((res) => ({
  value: res,
  label: res === 'auto' ? '自动' : res,
}))
const outputFormatOptions = computed<SelectOption[]>(() => {
  const base: SelectOption[] = [
    { value: 'auto', label: '自动格式' },
    { value: 'png', label: 'PNG 无损' },
    { value: 'jpeg', label: 'JPEG' },
    { value: 'webp', label: 'WebP' },
  ]
  if (isGptImage26Model(form.model)) {
    base.push({ value: 'gif', label: 'GIF 动图', badge: '2.6' })
    if (!inputImages.value.length) {
      base.push({ value: 'svg', label: 'SVG 矢量图', badge: '2.6' })
    }
  }
  return base
})
const gallerySortOptions: SelectOption[] = [
  { value: 'created_desc', label: '最新创建' },
  { value: 'created_asc', label: '最早创建' },
  { value: 'size_desc', label: '体积最大' },
  { value: 'name_asc', label: '名称排序' },
]

const sourceDisplay: Record<string, string> = {
  'banana-prompt-quicker': 'Banana',
  'awesome-gpt-image': 'GPT Image',
  'awesome-gpt4o-image-prompts': 'GPT-4o',
  'youmind-gpt-image-2': 'YouMind',
  'youmind-nano-banana-pro': 'Nano',
  'davidwu-gpt-image2-prompts': 'DavidWu',
  'freestylefly-gpt-image-2': 'Freestylefly',
}

const library = reactive<any>({ sources: [], syncing: true, prompt_count: 0, synced_at: '' })
const catalogModels = ref<CatalogModelEntry[]>([])
const pricingCatalogsBySite = reactive<Record<string, SitePricingCatalog>>({})
const boardAssets = ref<GalleryItem[]>([])

// Agent
type AgentEngineId = 'api' | 'codex' | 'claude' | 'agy'
type AgentSetupTabId = 'all' | 'agy' | 'codex' | 'claude'
type CliModelEntry = {
  id: string
  label: string
  description?: string
  default_effort?: string
  efforts?: string[]
}
type AgentRuntimeInfo = {
  id: AgentEngineId | string
  name: string
  badge?: string
  available: boolean
  binary?: string
  version?: string
  custom_path?: string
  install_cmd?: string
  can_auto_install?: boolean
  desktop_note?: string
  description?: string
  default_model?: string
  default_effort?: string
  models?: CliModelEntry[]
  ai_setup_prompt?: string
}

const agentEngineStorageKey = 'klong-studio-agent-engine-v1'
const cliModelsStorageKey = 'klong-studio-cli-models-v1'
const agentEffortStorageKey = 'klong-studio-agent-effort-v1'
const agentSessions = ref<Array<Record<string, any>>>([])
const activeAgentSession = ref<Record<string, any> | null>(null)
const agentRuntimes = ref<AgentRuntimeInfo[]>([
  { id: 'api', name: 'aikunAI Agent', badge: '内置联网', available: true, description: '内置多模态与联网检索助手' },
])
const agentEngine = ref<AgentEngineId>('api')
const cliAgentModel = ref('')
const agentReasoningEffort = ref('auto')
const cliModelByEngine = reactive<Record<string, string>>((() => {
  try { return JSON.parse(window.localStorage.getItem(cliModelsStorageKey) || '{}') || {} } catch { return {} }
})())
const effortByEngine = reactive<Record<string, string>>((() => {
  try { return JSON.parse(window.localStorage.getItem(agentEffortStorageKey) || '{}') || {} } catch { return {} }
})())
const agentSetupPrompts = reactive<Record<string, string>>({})
const agentSetupOpen = ref(false)
const agentSetupTab = ref<AgentSetupTabId>('all')
const copiedSetupPrompt = ref(false)
const cliCustomPathDraft = ref('')
const probingCliRuntimes = ref(false)
const installingCliRuntime = ref(false)
const agentModel = ref('')
const agentConnectionId = ref('')
const agentDraft = ref('')
const agentAttachedAssets = ref<Array<Record<string, any>>>([])
const sendingAgent = ref(false)
const agentJobsById = reactive<Record<string, Record<string, any>>>({})

// Image
const form = reactive<any>({
  prompt: '',
  connection_id: '',
  model: '',
  size: '1024x1024',
  aspect_ratio: '1:1',
  image_size: '1K',
  quality: 'auto',
  delivery: 'auto',
  output_format: 'auto',
  frame_count: '',
  frame_duration_ms: '',
  gif_only: true,
  filename: 'generated',
  count: 1,
  concurrency: 1,
})
const inputImages = ref<ReferenceImage[]>([])
const maskFile = ref<File | null>(null)
const maskPreviewUrl = ref('')
const submitting = ref(false)
const job = ref<Job | null>(null)
const startedAt = ref(0)
const elapsed = ref(0)

// Video (Unified Chronological Reference Queues: 100% Visual-to-Upload Order Guarantee)
type OrderedVideoImageRef = {
  id: string
  sourceKind: 'local' | 'asset' | 'url'
  name: string
  previewUrl: string
  file?: File
  assetId?: string
  remoteUrl?: string
  revokeOnRemove?: boolean
}
type OrderedVideoClipRef = {
  id: string
  sourceKind: 'local' | 'asset' | 'url'
  name: string
  previewUrl: string
  file?: File
  assetId?: string
  remoteUrl?: string
  durationSeconds?: number | null
  revokeOnRemove?: boolean
}
type OrderedVideoAudioRef = {
  id: string
  sourceKind: 'local' | 'url'
  name: string
  previewUrl: string
  file?: File
  remoteUrl?: string
  revokeOnRemove?: boolean
}
const videoForm = reactive({
  prompt: '',
  connection_id: '',
  model: '',
  aspect_ratio: '16:9',
  resolution: '720p',
  seconds: 5,
  task_mode: 'generate',
  grok_ref_mode: 'first_frame' as 'first_frame' | 'reference',
  style: 1,
  seed: '',
  filename: 'video',
  reference_url: '',
})
const videoImageQueue = ref<OrderedVideoImageRef[]>([])
const videoImageUrlDraft = ref('')
const videoClipQueue = ref<OrderedVideoClipRef[]>([])
const videoVideoUrlDraft = ref('')
const videoAudioQueue = ref<OrderedVideoAudioRef[]>([])
const videoAudioUrlDraft = ref('')
const videoLastFrameFile = ref<File | null>(null)
const videoLastFramePreview = ref('')
const videoJob = ref<Job | null>(null)
const videoSubmitting = ref(false)
const videoStartedAt = ref(0)
const videoElapsed = ref(0)

// History & Library
const jobHistory = ref<JobSummary[]>([])
const prompts = ref<Prompt[]>([])
const promptTotal = ref(0)
const categories = ref<string[]>([])
const hasMore = ref(true)
const loadingPrompts = ref(false)
const loadSentinel = ref<HTMLElement | null>(null)
const filters = reactive({ keyword: '', source: 'all', category: 'all' })
const broken = reactive(new Set<string>())

const galleryMediaType = ref<'all' | 'image' | 'video'>('all')
const galleryArchive = ref<'all' | 'pending' | 'done'>('all')
const galleryItems = ref<GalleryItem[]>([])
const galleryKeyword = ref('')
const gallerySort = ref('created_desc')
const galleryPageSize = ref('24')
const galleryPage = ref(1)
const galleryPageCount = ref(1)
const loadingGallery = ref(false)
const gallerySelectedIds = reactive(new Set<string>())
const galleryMutationBusy = ref(false)
const galleryArchiveBusy = ref(false)

const selectedImage = ref<GalleryItem | null>(null)
const imageViewerSource = ref<'gallery' | 'prompt'>('gallery')

// Settings
const connectionOpen = ref(false)
const settingsSection = ref<SettingsTab>('connections')
const settingsStatus = reactive<any>({
  auto_route_groups: true,
  active_connection_id: '',
  active_connection: null,
  connections: [],
  keyring: { image_models: [], video_models: [], chat_models: [], model_owners: {} },
  base_url: 'https://api.aikun.chat',
})
const editingConnectionId = ref('')
const connectionForm = reactive({
  name: '',
  base_url: 'https://api.aikun.chat',
  api_key: '',
  default_model: 'gpt-image-2',
  m2a_protocol: false,
})
const testedModels = ref<string[]>([])
const testedVideoModels = ref<string[]>([])
const testedChatModels = ref<string[]>([])
const testedAllModels = ref<string[]>([])
const testedDetectedGroups = ref<string[]>([])
const testingConnection = ref(false)
const savingConnection = ref(false)

const storageStatus = reactive<any>({ output_dir: '', default_output_dir: '', locked: false, image_count: 0, total_bytes: 0 })
const storageDraftPath = ref('')
const storageBusy = ref(false)

const toasts = ref<ToastEntry[]>([])
const confirmation = ref<Required<ConfirmationOptions> | null>(null)

let observer: IntersectionObserver | null = null
let filterTimer: ReturnType<typeof setTimeout> | undefined
let galleryFilterTimer: ReturnType<typeof setTimeout> | undefined
let libraryTimer: ReturnType<typeof setTimeout> | undefined
let agentPollTimer: ReturnType<typeof setTimeout> | undefined
let elapsedTickTimer: ReturnType<typeof setInterval> | undefined
let requestVersion = 0
let galleryRequestVersion = 0
let toastSequence = 0
let inputImageSequence = 0
let confirmationResolver: ((confirmed: boolean) => void) | null = null
const pollingJobIds = new Set<string>()

// Computed
const connections = computed<ConnectionProfile[]>(() => settingsStatus.connections || [])
const readyGroupCount = computed(() => connections.value.filter((c) => c.key_configured).length)
const hasAnyReadyKey = computed(() => readyGroupCount.value > 0)
const onlyPresetKeys = computed(() => {
  const ready = connections.value.filter((c) => c.key_configured)
  return ready.length > 0 && ready.every((c) => c.readonly)
})
const activeConnection = computed<ConnectionProfile | null>(() => (
  connections.value.find((item) => item.id === settingsStatus.active_connection_id)
  || settingsStatus.active_connection
  || null
))
const activeConnectionLabel = computed(() => activeConnection.value?.name || '密钥已连接')
const editingConnection = computed<ConnectionProfile | null>(() => (
  connections.value.find((item) => item.id === editingConnectionId.value) || null
))
const syncedCounts = computed(() => ({
  image: testedModels.value.length || editingConnection.value?.models?.length || 0,
  video: testedVideoModels.value.length || editingConnection.value?.video_models?.length || 0,
  chat: testedChatModels.value.length || editingConnection.value?.chat_models?.length || 0,
}))

// Project Folders, Cross-Folder Scope, Built-in Micro-Canvas & Prompt Skill State
const projectFolders = ref<ProjectFolderItem[]>([{ id: 'default', name: '默认项目', image_count: 0, video_count: 0 }])
const activeProjectId = ref<string>('default')
const allMediaAssets = ref<GalleryItem[]>([])
const refPickerScope = ref<'current' | 'starred' | 'all'>('current')
const galleryProjectFilter = ref<string>('all')

const canvasComposerOpen = ref(false)
const canvasInitialAssets = ref<Array<{ url: string; name?: string }>>([])
const canvasInitialRatio = ref('1:1')

const promptSkillQuery = ref('')
const promptSkillMedia = ref<'image' | 'video'>('image')
const promptSkillBusy = ref(false)
const promptSkillResult = ref<Record<string, any> | null>(null)
const promptViewerTwist = ref('')
const promptUnlockBusy = ref(false)

const activeProjectName = computed(() => (
  projectFolders.value.find((f) => f.id === activeProjectId.value)?.name || '默认项目'
))

const galleryProjectFilterOptions = computed<SelectOption[]>(() => [
  { value: 'all', label: '全部文件夹' },
  { value: '__starred__', label: '星标常用' },
  ...projectFolders.value.map((f) => ({ value: f.id, label: `文件夹：${f.name}` })),
])

const imageHistoryItems = computed(() => (
  jobHistory.value.filter((item) => item.media_type !== 'video' && (item.project_id || 'default') === activeProjectId.value)
))
const videoHistoryItems = computed(() => (
  jobHistory.value.filter((item) => item.media_type === 'video' && (item.project_id || 'default') === activeProjectId.value)
))
const allImageAssets = computed(() => allMediaAssets.value.filter((item) => item.media_type !== 'video'))
const allVideoAssets = computed(() => allMediaAssets.value.filter((item) => item.media_type === 'video'))
const boardImageAssets = computed(() => (
  boardAssets.value.filter((item) => item.media_type !== 'video' && (item.project_id || 'default') === activeProjectId.value)
))
const boardVideoAssets = computed(() => (
  boardAssets.value.filter((item) => item.media_type === 'video' && (item.project_id || 'default') === activeProjectId.value)
))
// 画作舞台：只显示还没归档的作品；归档后从舞台消失，进入作品归档
const stageFeedImages = computed(() => folderFeedImageAssets.value.filter((item: any) => !item.archived_at))
const folderFeedImageAssets = computed(() => {
  const activeBatchIds = new Set(
    (job.value?.result?.images || []).map((img: any) => String(img?.id || '')).filter(Boolean),
  )
  return boardImageAssets.value.filter((item) => !activeBatchIds.has(String(item.id)))
})
const scopedPickerImages = computed(() => {
  if (refPickerScope.value === 'starred') return allImageAssets.value.filter((i) => Boolean(i.starred))
  if (refPickerScope.value === 'current') return allImageAssets.value.filter((i) => (i.project_id || 'default') === activeProjectId.value)
  return allImageAssets.value
})
const scopedPickerVideos = computed(() => {
  if (refPickerScope.value === 'starred') return allVideoAssets.value.filter((i) => Boolean(i.starred))
  if (refPickerScope.value === 'current') return allVideoAssets.value.filter((i) => (i.project_id || 'default') === activeProjectId.value)
  return allVideoAssets.value
})

const isAgentRunning = computed(() => (
  sendingAgent.value
  || activeAgentSession.value?.status === 'running'
  || activeAgentSession.value?.status === 'awaiting_approval'
))

const currentVideoSpec = computed(() => videoModelSpec(videoForm.model))
const availableVideoSeconds = computed(() => {
  const spec = currentVideoSpec.value
  const candidates = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30].filter((s) => s >= spec.min_seconds && s <= spec.max_seconds)
  const picked = candidates.length > 5
    ? [spec.min_seconds, spec.default_seconds, 5, 10, 15, spec.max_seconds]
        .filter((v, idx, arr) => v >= spec.min_seconds && v <= spec.max_seconds && arr.indexOf(v) === idx)
        .sort((a, b) => a - b)
        .slice(0, 5)
    : candidates
  return picked.length ? picked : [spec.default_seconds]
})

const minimaxStyleOptions: TabOption<number>[] = [
  { value: 1, label: '文戏 1' },
  { value: 2, label: '文戏 2' },
  { value: 3, label: '武戏 1' },
  { value: 4, label: '武戏 2' },
]

const videoTaskModeOptions = computed<TabOption<string>[]>(() => {
  const labelMap: Record<string, string> = { generate: '常规生成', edit: '视频编辑', extend: '续拍延长' }
  return currentVideoSpec.value.modes.map((m) => ({ value: m, label: labelMap[m] || m }))
})

const maxVideoRefImages = computed(() => currentVideoSpec.value.max_reference_images ?? 10)
const maxVideoRefVideos = computed(() => currentVideoSpec.value.max_reference_videos ?? 0)
const maxVideoRefAudios = computed(() => currentVideoSpec.value.max_reference_audios ?? 0)
const maxTotalVideoRefs = computed(() => currentVideoSpec.value.max_total_references ?? 20)

const isSeedanceEditOrExtend = computed(() => (
  String(videoForm.model || '').toLowerCase().startsWith('seedance')
  && (videoForm.task_mode === 'edit' || videoForm.task_mode === 'extend')
))

const totalVideoRefImages = computed(() => videoImageQueue.value.length)
const totalVideoRefVideos = computed(() => videoClipQueue.value.length)
const totalVideoRefAudios = computed(() => videoAudioQueue.value.length)
const totalVideoAllRefs = computed(() => (
  totalVideoRefImages.value + totalVideoRefVideos.value + totalVideoRefAudios.value
))

function formatVideoImgTag(oneBasedIdx: number): string {
  return String(videoForm.model || '').toLowerCase() === 'minimax-h3'
    ? `<Picture ${oneBasedIdx}>`
    : `@图${oneBasedIdx}`
}

function formatVideoImgBadge(zeroBasedIdx: number): string {
  const low = String(videoForm.model || '').toLowerCase()
  if (low === 'minimax-h3') return `Pic ${zeroBasedIdx + 1}`
  if (zeroBasedIdx === 0 && (videoLastFramePreview.value || (low === 'grok-imagine-video-1.5' && videoImageQueue.value.length === 1 && videoForm.grok_ref_mode !== 'reference'))) {
    return '首帧'
  }
  return `@图${zeroBasedIdx + 1}`
}

function formatVideoAudioTag(oneBasedIdx: number): string {
  return String(videoForm.model || '').toLowerCase() === 'minimax-h3'
    ? `<Audio ${oneBasedIdx}>`
    : `@音频${oneBasedIdx}`
}

function formatVideoAudioBadge(oneBasedIdx: number): string {
  return String(videoForm.model || '').toLowerCase() === 'minimax-h3'
    ? `Audio ${oneBasedIdx}`
    : `@音频${oneBasedIdx}`
}

const imageMentionItems = computed<MentionAssetItem[]>(() => (
  inputImages.value.map((img, idx) => ({
    key: img.id,
    modality: 'image',
    index: idx + 1,
    tag: `@图${idx + 1}`,
    shortBadge: `图${idx + 1}`,
    name: img.name || `参考图 ${idx + 1}`,
    previewUrl: img.previewUrl,
    roleHint: `第 ${idx + 1} 张上传`,
  }))
))

const videoMentionItems = computed<MentionAssetItem[]>(() => {
  if (isSeedanceEditOrExtend.value) {
    return videoClipQueue.value.slice(0, 1).map((clip) => ({
      key: clip.id,
      modality: 'video',
      index: 1,
      tag: '@视频1',
      shortBadge: '视频1',
      name: clip.name,
      previewUrl: clip.previewUrl,
      roleHint: videoForm.task_mode === 'extend' ? '续拍原视频' : '编辑原视频',
    }))
  }
  const list: MentionAssetItem[] = []
  videoImageQueue.value.forEach((vImg, idx) => {
    list.push({
      key: vImg.id,
      modality: 'image',
      index: idx + 1,
      tag: formatVideoImgTag(idx + 1),
      shortBadge: formatVideoImgBadge(idx),
      name: vImg.name,
      previewUrl: vImg.previewUrl,
      roleHint: idx === 0 && videoLastFramePreview.value ? '首帧起始图' : `第 ${idx + 1} 张图片`,
    })
  })
  videoClipQueue.value.forEach((clip, idx) => {
    list.push({
      key: clip.id,
      modality: 'video',
      index: idx + 1,
      tag: `@视频${idx + 1}`,
      shortBadge: `视频${idx + 1}`,
      name: clip.name,
      previewUrl: clip.previewUrl,
      roleHint: clip.durationSeconds ? `${Math.round(clip.durationSeconds)}s 视频` : `第 ${idx + 1} 段视频`,
    })
  })
  videoAudioQueue.value.forEach((aud, idx) => {
    list.push({
      key: aud.id,
      modality: 'audio',
      index: idx + 1,
      tag: formatVideoAudioTag(idx + 1),
      shortBadge: formatVideoAudioBadge(idx + 1),
      name: aud.name,
      roleHint: `第 ${idx + 1} 段音频`,
    })
  })
  return list
})

const videoPromptRefTags = computed<string[]>(() => {
  const tags: string[] = []
  if (isSeedanceEditOrExtend.value) {
    if (totalVideoRefVideos.value > 0) tags.push('@视频1')
    return tags
  }
  for (let i = 1; i <= totalVideoRefImages.value; i += 1) tags.push(formatVideoImgTag(i))
  for (let i = 1; i <= totalVideoRefVideos.value; i += 1) tags.push(`@视频${i}`)
  for (let i = 1; i <= totalVideoRefAudios.value; i += 1) tags.push(formatVideoAudioTag(i))
  return tags
})

function normalizePricingSiteUrl(rawUrl?: string): string {
  const s = String(rawUrl || '').trim()
  if (!s || s.startsWith('/api/preset-proxy') || s.includes('服务端安全托管')) {
    return 'https://api.aikun.chat'
  }
  return s.replace(/\/+$/, '').replace(/\/v1$/i, '')
}

function resolveConnectionForPricing(explicitConnId: string, targetModel: string): ConnectionProfile | null {
  const ready = connections.value.filter((c) => c.key_configured)
  if (!ready.length) return null
  const lower = String(targetModel || '').trim().toLowerCase()
  const hasModel = (c: ConnectionProfile) => {
    const all = [...(c.all_models || []), ...(c.models || []), ...(c.video_models || []), ...(c.chat_models || [])]
    return !all.length || all.some((m) => m.toLowerCase() === lower)
  }
  if (explicitConnId) {
    const exact = ready.find((c) => c.id === explicitConnId)
    if (exact && (!lower || hasModel(exact))) return exact
  }
  const activeId = String(settingsStatus.active_connection_id || '')
  const active = ready.find((c) => c.id === activeId)
  if (active && !active.is_preset && (!lower || hasModel(active))) return active
  if (lower) {
    const personalHit = ready.find((c) => !c.is_preset && hasModel(c))
    if (personalHit) return personalHit
    const presetHit = ready.find((c) => c.is_preset && hasModel(c))
    if (presetHit) return presetHit
  }
  return active || ready[0] || null
}

function catalogForConnection(conn: ConnectionProfile | null): SitePricingCatalog | null {
  const site = normalizePricingSiteUrl(conn?.base_url)
  return pricingCatalogsBySite[site] || pricingCatalogsBySite['https://api.aikun.chat'] || Object.values(pricingCatalogsBySite)[0] || null
}

const imageCostEstimate = computed<CostEstimateResult>(() => {
  if (!hasAnyReadyKey.value || !form.model) {
    return { kind: 'unknown', ctaSuffix: '', tooltip: '' }
  }
  const conn = resolveConnectionForPricing(form.connection_id, form.model)
  const cat = catalogForConnection(conn)
  return estimateImageJobCost({
    model: form.model,
    count: Math.max(1, Number(form.count) || 1),
    resolutionTier: activeImageResolution.value,
    inputImageCount: inputImages.value.length,
    quality: form.quality,
    connection: conn,
    catalog: cat,
  })
})

const knownVideoRefDurationSeconds = computed<number>(() => {
  const activeClips = isSeedanceEditOrExtend.value ? videoClipQueue.value.slice(0, 1) : videoClipQueue.value
  return activeClips.reduce((sum, clip) => sum + (Number(clip.durationSeconds) > 0 ? Number(clip.durationSeconds) : 0), 0)
})

const hasUnknownVideoRefDuration = computed<boolean>(() => {
  const activeClips = isSeedanceEditOrExtend.value ? videoClipQueue.value.slice(0, 1) : videoClipQueue.value
  return activeClips.some((clip) => !(Number(clip.durationSeconds) > 0))
})

const videoCostEstimate = computed<CostEstimateResult>(() => {
  if (!hasAnyReadyKey.value || !videoForm.model) {
    return { kind: 'unknown', ctaSuffix: '', tooltip: '' }
  }
  const conn = resolveConnectionForPricing(videoForm.connection_id, videoForm.model)
  const cat = catalogForConnection(conn)
  return estimateVideoJobCost({
    model: videoForm.model,
    resolution: videoForm.resolution,
    seconds: Number(videoForm.seconds) || 5,
    inputImageCount: isSeedanceEditOrExtend.value ? 0 : totalVideoRefImages.value,
    refVideoSeconds: knownVideoRefDurationSeconds.value,
    hasUnknownRefVideoDuration: hasUnknownVideoRefDuration.value,
    connection: conn,
    catalog: cat,
  })
})

const videoSubmitButtonText = computed<string>(() => {
  const base = videoForm.task_mode === 'extend'
    ? '提交续拍延长'
    : (videoForm.task_mode === 'edit' ? '提交视频编辑' : '生成视频')
  return videoCostEstimate.value.ctaSuffix
    ? `${base}（${videoCostEstimate.value.ctaSuffix}）`
    : base
})

const activeStageVideoAsset = computed<Record<string, any> | null>(() => {
  const vidId = videoJob.value?.result?.videos?.[0]?.id
  if (vidId) {
    const match = boardVideoAssets.value.find((item) => String(item.id) === String(vidId))
    if (match) return match
  }
  const url = videoJob.value?.result?.videos?.[0]?.url
  if (url) {
    const byUrl = boardVideoAssets.value.find((item) => item.url === url)
    if (byUrl) return byUrl
  }
  return null
})

const isGrokSingleFirstFrame = computed(() => (
  String(videoForm.model || '').toLowerCase() === 'grok-imagine-video-1.5'
  && totalVideoRefImages.value === 1
  && !videoLastFrameFile.value
  && videoForm.grok_ref_mode !== 'reference'
))

const isImageOnPreset = computed<boolean>(() => {
  const conn = resolveConnectionForPricing(form.connection_id, form.model)
  return Boolean(conn?.is_preset || String(form.connection_id || '').startsWith('preset-'))
})

const isVideoOnPreset = computed<boolean>(() => {
  const conn = resolveConnectionForPricing(videoForm.connection_id, videoForm.model)
  return Boolean(conn?.is_preset || String(videoForm.connection_id || '').startsWith('preset-'))
})

const imageCountTabOptions = computed<TabOption<number>[]>(() => (
  (isImageOnPreset.value ? [1, 2] : [1, 2, 4, 8, 16]).map((n) => ({
    value: n,
    label: `${n} 张`,
  }))
))

const concurrencyModeOptions = computed<TabOption<string>[]>(() => (
  isImageOnPreset.value
    ? [{ value: '1', label: '1 串行 (体验通道限制)' }]
    : [
        { value: 'auto', label: '自动并发' },
        { value: '1', label: '1 串行' },
        { value: '2', label: '2 并发' },
        { value: '4', label: '4 并发' },
        { value: 'all', label: '全并发' },
      ]
))

function isJobUsingPreset(j: Job | null | undefined): boolean {
  if (!j) return false
  const cid = String(j.connection_id || '')
  if (cid.startsWith('preset-')) return true
  if (cid) {
    const conn = connections.value.find((c) => c.id === cid)
    if (conn) return Boolean(conn.is_preset)
  }
  return false
}

const runningImageJobs = computed<Job[]>(() => {
  const map = new Map<string, Job>()
  if (job.value && job.value.id && ['queued', 'running'].includes(String(job.value.status || ''))) {
    map.set(job.value.id, job.value)
  }
  for (const j of Object.values(agentJobsById)) {
    if (j && j.id && j.media_type !== 'video' && ['queued', 'running'].includes(String(j.status || ''))) {
      map.set(j.id, j)
    }
  }
  return [...map.values()].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
})

const runningVideoJobs = computed<Job[]>(() => {
  const map = new Map<string, Job>()
  if (videoJob.value && videoJob.value.id && ['queued', 'running'].includes(String(videoJob.value.status || ''))) {
    map.set(videoJob.value.id, videoJob.value)
  }
  for (const j of Object.values(agentJobsById)) {
    if (j && j.id && j.media_type === 'video' && ['queued', 'running'].includes(String(j.status || ''))) {
      map.set(j.id, j)
    }
  }
  return [...map.values()].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
})

const anyPresetJobRunning = computed<boolean>(() => (
  [...runningImageJobs.value, ...runningVideoJobs.value].some((j) => isJobUsingPreset(j))
))

const stoppingImageJob = ref(false)

async function stopImageJob() {
  const jobId = String(job.value?.id || '')
  if (!jobId || stoppingImageJob.value) return
  stoppingImageJob.value = true
  try {
    await api(`/api/jobs/${jobId}/cancel`, { method: 'POST' })
    const updated = await api(`/api/jobs/${jobId}`)
    job.value = updated as Job
    showToast('info', '已停止生成')
    await loadBoardAssets()
  } catch (error: any) {
    showToast('error', error?.message || '停止失败')
  } finally {
    stoppingImageJob.value = false
  }
}

const isImageJobRunning = computed(() => (
  Boolean(job.value && ['queued', 'running'].includes(String(job.value.status || '')))
))
const isImageBusy = computed(() => submitting.value || isImageJobRunning.value)
const isImageSubmitLocked = computed(() => (
  submitting.value || (isImageOnPreset.value && anyPresetJobRunning.value)
))

const isVideoJobRunning = computed(() => (
  Boolean(videoJob.value && ['queued', 'running'].includes(String(videoJob.value.status || '')))
))
const isVideoBusy = computed(() => videoSubmitting.value || isVideoJobRunning.value)
const isVideoSubmitLocked = computed(() => (
  videoSubmitting.value || (isVideoOnPreset.value && anyPresetJobRunning.value)
))

function focusRunningImageJob(target: Job) {
  job.value = agentJobsById[target.id] || target
  startedAt.value = Date.parse(job.value.started_at || job.value.created_at || '') || Date.now()
  elapsed.value = Math.max(0, Math.round((Date.now() - startedAt.value) / 1000))
}

function focusRunningVideoJob(target: Job) {
  videoJob.value = agentJobsById[target.id] || target
  videoStartedAt.value = Date.parse(videoJob.value.started_at || videoJob.value.created_at || '') || Date.now()
  videoElapsed.value = Math.max(0, Math.round((Date.now() - videoStartedAt.value) / 1000))
}

const canSubmitVideo = computed(() => {
  if (isSeedanceEditOrExtend.value) {
    return Boolean(videoForm.prompt.trim()) && totalVideoRefVideos.value >= 1
  }
  return Boolean(videoForm.prompt.trim()) || isGrokSingleFirstFrame.value
})

const videoResolutionCapHint = computed(() => {
  const low = String(videoForm.model || '').toLowerCase()
  if (low === 'grok-imagine-video-1.5' && (videoLastFramePreview.value || totalVideoRefImages.value > 1 || (totalVideoRefImages.value === 1 && videoForm.grok_ref_mode === 'reference'))) {
    return '首尾帧/主体参考最高 720p'
  }
  if (low.startsWith('seedance') && (isSeedanceEditOrExtend.value || totalVideoRefVideos.value > 0) && currentVideoSpec.value.resolutions.some((r) => r === '1080p' || r === '4k')) {
    return '参考视频/编辑延长最高 720p'
  }
  return ''
})

const videoResolutionTabOptions = computed<TabOption<string>[]>(() => {
  const low = String(videoForm.model || '').toLowerCase()
  const grokNeeds720Max = low === 'grok-imagine-video-1.5' && (
    Boolean(videoLastFrameFile.value)
    || totalVideoRefImages.value > 1
    || (totalVideoRefImages.value === 1 && videoForm.grok_ref_mode === 'reference')
  )
  const seedanceNeeds720Max = low.startsWith('seedance') && (isSeedanceEditOrExtend.value || totalVideoRefVideos.value > 0)
  return currentVideoSpec.value.resolutions
    .filter((res) => !(grokNeeds720Max && res === '1080p') && !(seedanceNeeds720Max && (res === '1080p' || res === '4k')))
    .map((res) => ({ value: res, label: res }))
})

const videoSecondsTabOptions = computed<TabOption<number>[]>(() => (
  availableVideoSeconds.value.map((sec) => ({ value: sec, label: `${sec}s` }))
))

const supportedQualities = computed(() => modelQualityOptions(form.model))
const qualitySelectOptions = computed<SelectOption[]>(() => (
  supportedQualities.value.map((q) => ({ value: q, label: q === 'auto' ? '自动质量' : q.toUpperCase() }))
))

const promptCategoryOptions = computed<SelectOption[]>(() => [
  { value: 'all', label: '全部分类' },
  ...categories.value.map((c) => ({ value: c, label: c })),
])

// Progressive Image Loading & Balanced Horizontal Masonry + Batch Slot Engine
const windowWidth = ref<number>(typeof window !== 'undefined' ? window.innerWidth : 1440)
function onWindowResize() {
  windowWidth.value = window.innerWidth
}
const loadedImgUrls = reactive(new Set<string>())
function isImgLoaded(url?: string): boolean {
  return !url || loadedImgUrls.has(url)
}
function markImgLoaded(url?: string) {
  if (url) loadedImgUrls.add(url)
}

const dismissedFailureStorageKey = 'klong-studio-dismissed-failures-v1'
const dismissedFailureKeys = reactive(new Set<string>((() => {
  try {
    const arr = JSON.parse(window.sessionStorage.getItem(dismissedFailureStorageKey) || '[]')
    return Array.isArray(arr) ? arr.map(String) : []
  } catch {
    return []
  }
})()))
function persistDismissedFailures() {
  try {
    window.sessionStorage.setItem(dismissedFailureStorageKey, JSON.stringify([...dismissedFailureKeys].slice(-200)))
  } catch {}
}

type ParsedFriendlyError = {
  title: string
  summary: string
  hasExtraRaw: boolean
}

function parseFriendlyJobError(rawInput: unknown): ParsedFriendlyError {
  const raw = String(rawInput || '').trim()
  if (!raw) {
    return { title: '生成未完成', summary: '上游未返回有效结果，可点击重试或移除此卡片。', hasExtraRaw: false }
  }
  const stripped = raw
    .replace(/^Image\s+\d+\s+failed(?:\s+after\s+\d+\s+attempts)?:\s*/i, '')
    .trim()

  const assistantIdx = stripped.toLowerCase().indexOf('assistant text:')
  if (assistantIdx >= 0 || stripped.toLowerCase().includes('did not return a final image')) {
    const noteRaw = assistantIdx >= 0 ? stripped.slice(assistantIdx + 'assistant text:'.length) : stripped
    const cleanNote = noteRaw
      .replace(/upstream did not return a final image;?/gi, '')
      .replace(/\*\*/g, '')
      .replace(/`/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    return {
      title: '模型仅返回了文本说明，未输出图像',
      summary: cleanNote
        ? (cleanNote.length > 110 ? `${cleanNote.slice(0, 108)}…` : cleanNote)
        : '该模型当前将请求按文本对话回复，建议调整提示词为直接画面描述或重试一张。',
      hasExtraRaw: raw.length > 130,
    }
  }
  const low = stripped.toLowerCase()
  if (low.includes('remote end closed') || low.includes('connection') || low.includes('timed out') || low.includes('timeout') || low.includes('aborted')) {
    return {
      title: '网络连接中断或生成超时',
      summary: '长耗时渲染途中代理或上游连接断开，点击「补画此张」即可单独重跑。',
      hasExtraRaw: true,
    }
  }
  if (low.includes('429') || low.includes('rate limit') || low.includes('too many requests')) {
    return {
      title: '当前通道并发繁忙 (429)',
      summary: '上游节点瞬时请求较多，稍候片刻点击重试即可恢复。',
      hasExtraRaw: raw.length > 80,
    }
  }
  if (low.includes('401') || low.includes('403') || low.includes('quota') || low.includes('余额') || low.includes('令牌')) {
    return {
      title: '密钥权限受限或额度不足',
      summary: stripped.slice(0, 110),
      hasExtraRaw: stripped.length > 110,
    }
  }
  if (low.includes('invalid task protocol request')) {
    return {
      title: '多模态素材包解析超时或超出网关单次限制',
      summary: '上传的多张参考图或视频体积较大导致网关预处理超时，工作台现已自动切换二进制直传，若仍触发请适当压缩参考视频体积后重试。',
      hasExtraRaw: true,
    }
  }
  if (low.includes('multipart file exceeds') || low.includes('exceeds size limit') || low.includes('total uploaded media size exceeds')) {
    return {
      title: '参考素材体积超出网关单文件上限',
      summary: stripped.slice(0, 115),
      hasExtraRaw: stripped.length > 115,
    }
  }
  if (low.includes('safety') || low.includes('moderation') || low.includes('policy') || low.includes('content_filter') || stripped.includes('敏感') || stripped.includes('拦截')) {
    return {
      title: '触发内容安全策略拦截',
      summary: '提示词或参考图触发了上游安全审核，建议微调描述措辞后重试。',
      hasExtraRaw: true,
    }
  }
  const cleanMsg = stripped.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
  return {
    title: '生成未完成',
    summary: cleanMsg.length > 115 ? `${cleanMsg.slice(0, 112)}…` : cleanMsg,
    hasExtraRaw: raw.length > 120,
  }
}

const batchCardAspectNumber = computed<number>(() => {
  const j = job.value
  if (!j) return 1
  const firstImg = j.result?.images?.[0]
  if (firstImg?.width && firstImg?.height && firstImg.height > 0) return firstImg.width / firstImg.height
  const currentBatch = j.result?.current_batch
  const rawRatio = String(
    currentBatch?.submitted_aspect_ratio
    || currentBatch?.aspect_ratio
    || j.submitted_aspect_ratio
    || j.aspect_ratio
    || '',
  ).trim()
  if (/^\d+\s*:\s*\d+$/.test(rawRatio)) {
    const [w, h] = rawRatio.split(':').map((n) => Number(n.trim()))
    if (w > 0 && h > 0) return w / h
  }
  const rawSize = String(currentBatch?.size || j.size || '').trim()
  const m = rawSize.match(/^(\d+)\s*[xX×]\s*(\d+)$/)
  if (m) {
    const w = Number(m[1])
    const h = Number(m[2])
    if (w > 0 && h > 0) return w / h
  }
  return 1
})

const batchCardAspectCss = computed<string>(() => {
  const j = job.value
  if (!j) return '1 / 1'
  const firstImg = j.result?.images?.[0]
  if (firstImg?.width && firstImg?.height) return `${firstImg.width} / ${firstImg.height}`
  const currentBatch = j.result?.current_batch
  const rawRatio = String(
    currentBatch?.submitted_aspect_ratio
    || currentBatch?.aspect_ratio
    || j.submitted_aspect_ratio
    || j.aspect_ratio
    || '',
  ).trim()
  if (/^\d+\s*:\s*\d+$/.test(rawRatio)) {
    const [w, h] = rawRatio.split(':').map((n) => Number(n.trim()))
    if (w > 0 && h > 0) return `${w} / ${h}`
  }
  const rawSize = String(currentBatch?.size || j.size || '').trim()
  const m = rawSize.match(/^(\d+)\s*[xX×]\s*(\d+)$/)
  if (m) {
    const w = Number(m[1])
    const h = Number(m[2])
    if (w > 0 && h > 0) return `${w} / ${h}`
  }
  return '1 / 1'
})

const jobStageSizeLabel = computed<string>(() => {
  const j = job.value
  if (!j) return ''
  const currentBatch = j.result?.current_batch
  const ratio = String(currentBatch?.submitted_aspect_ratio || currentBatch?.aspect_ratio || j.submitted_aspect_ratio || j.aspect_ratio || '').trim()
  const tier = String(currentBatch?.submitted_image_size || currentBatch?.image_size || j.submitted_image_size || j.image_size || '').trim()
  const size = String(currentBatch?.size || j.size || '').trim()
  if (ratio && ratio !== 'auto' && tier && tier !== 'auto') return `${ratio} / ${tier}`
  if (size && size !== 'auto') return size
  if (ratio && ratio !== 'auto') return ratio
  return ''
})

const stageBatchImageCount = computed<number>(() => (
  Array.isArray(job.value?.result?.images) ? job.value.result.images.length : 0
))

const visibleBatchFailures = computed<Array<{ key: string; index: number; error: string }>>(() => {
  const j = job.value
  if (!j) return []
  const rawFailures = Array.isArray(j.result?.failures) ? j.result.failures : []
  const out: Array<{ key: string; index: number; error: string }> = []
  if (rawFailures.length) {
    rawFailures.forEach((f: any, idx: number) => {
      const slotIdx = Number(f?.index) || (stageBatchImageCount.value + idx + 1)
      const key = `${j.id}:${f?.batch_id || 'init'}:${slotIdx}:${idx}`
      if (!dismissedFailureKeys.has(key)) {
        out.push({ key, index: slotIdx, error: String(f?.error || j.error || '生成失败') })
      }
    })
  } else if (j.error && !['queued', 'running'].includes(j.status) && stageBatchImageCount.value === 0) {
    const key = `${j.id}:root:1:0`
    if (!dismissedFailureKeys.has(key)) {
      out.push({ key, index: 1, error: String(j.error) })
    }
  }
  return out
})

type StageBatchSlot = {
  key: string
  kind: 'image' | 'loading' | 'error'
  displayIndex: number
  image?: Record<string, any>
  failureKey?: string
  parsedError?: ParsedFriendlyError
}

const stageBatchSlots = computed<StageBatchSlot[]>(() => {
  const j = job.value
  if (!j) return []
  const imgs: Array<Record<string, any>> = Array.isArray(j.result?.images) ? j.result.images : []
  const isRunning = ['queued', 'running'].includes(String(j.status))
  const currentBatch = j.result?.current_batch
  const pendingCount = isRunning
    ? (currentBatch
        ? Math.max(0, (Number(currentBatch.count) || 1) - (Number(currentBatch.succeeded) || 0) - (Number(currentBatch.failed) || 0))
        : Math.max(0, (Number(j.count) || 1) - imgs.length - (Array.isArray(j.result?.failures) ? j.result.failures.length : 0)))
    : 0

  const slots: StageBatchSlot[] = []
  imgs.forEach((img, idx) => {
    slots.push({
      key: `img-${img.id || img.index || idx}`,
      kind: 'image',
      displayIndex: slots.length + 1,
      image: img,
    })
  })
  visibleBatchFailures.value.forEach((fail) => {
    slots.push({
      key: `err-${fail.key}`,
      kind: 'error',
      displayIndex: slots.length + 1,
      failureKey: fail.key,
      parsedError: parseFriendlyJobError(fail.error),
    })
  })
  for (let i = 0; i < pendingCount; i += 1) {
    slots.push({
      key: `load-${i}`,
      kind: 'loading',
      displayIndex: slots.length + 1,
    })
  }
  return slots
})

const batchGridClass = computed(() => {
  const n = stageBatchSlots.value.length
  if (n <= 1) return 'cols-1'
  if (n === 2) return 'cols-2'
  if (n === 3) return 'cols-3'
  if (n === 4) return 'cols-4'
  return 'cols-multi'
})

function distributeBalancedColumns<T>(items: T[], colCount: number, estimateRatio: (item: T) => number): T[][] {
  const safeCols = Math.max(1, colCount)
  if (safeCols === 1) return [items]
  const cols: T[][] = Array.from({ length: safeCols }, () => [])
  const heights = new Array<number>(safeCols).fill(0)
  for (const item of items) {
    let minIdx = 0
    for (let i = 1; i < safeCols; i += 1) {
      if (heights[i] < heights[minIdx] - 0.02) minIdx = i
    }
    cols[minIdx].push(item)
    heights[minIdx] += Math.max(0.45, Math.min(2.2, estimateRatio(item))) + 0.08
  }
  return cols
}

const boardColCount = computed(() => {
  const w = windowWidth.value
  if (w >= 1720) return 4
  if (w >= 1120) return 3
  if (w >= 640) return 2
  return 1
})

const promptColCount = computed(() => {
  const w = windowWidth.value
  if (w >= 1840) return 5
  if (w >= 1260) return 4
  if (w >= 860) return 3
  if (w >= 560) return 2
  return 1
})

const balancedBoardColumns = computed(() => (
  distributeBalancedColumns(stageFeedImages.value, boardColCount.value, (img) => (
    (img.width && img.height && img.width > 0) ? (img.height / img.width) : 1
  ))
))

const balancedPromptColumns = computed(() => (
  distributeBalancedColumns(prompts.value, promptColCount.value, (it) => (
    it.preview ? 1.15 : 0.65
  ))
))

const galleryArchiveTabOptions: TabOption<'all' | 'pending' | 'done'>[] = [
  { value: 'all', label: '全部' },
  { value: 'pending', label: '待归档' },
  { value: 'done', label: '已归档' },
]

function setGalleryArchive(value: string) {
  galleryArchive.value = value as 'all' | 'pending' | 'done'
  void resetGallery(1)
}

const galleryMediaTabOptions = computed<TabOption<'all' | 'image' | 'video'>[]>(() => [
  { value: 'all', label: `全部 (${storageStatus.image_count || 0})` },
  { value: 'image', label: `图像 (${storageStatus.photo_count ?? storageStatus.image_count ?? 0})` },
  ...(videoEnabled ? [{ value: 'video' as const, label: `视频 (${storageStatus.video_count ?? 0})` }] : []),
])

function downloadHref(url: string) {
  return url ? (studioRuntime?.downloadUrl(url) || url) : ''
}

const rawVideoStageUrl = computed(() => (
  videoJob.value?.result?.videos?.[0]?.url || videoJob.value?.video_url || ''
))
const videoDownloadUrl = computed(() => downloadHref(rawVideoStageUrl.value))
const viewerDownloadUrl = computed(() => downloadHref(selectedImage.value?.url || ''))

function inferDownloadExtension(url: string, mimeType = ''): string {
  const mime = String(mimeType || '').toLowerCase()
  if (mime.includes('video/mp4')) return '.mp4'
  if (mime.includes('video/webm')) return '.webm'
  if (mime.includes('video/quicktime')) return '.mov'
  if (mime.includes('image/jpeg')) return '.jpg'
  if (mime.includes('image/webp')) return '.webp'
  if (mime.includes('image/gif')) return '.gif'
  if (mime.includes('image/svg')) return '.svg'
  if (mime.includes('image/png')) return '.png'
  const cleanPath = String(url || '').split('#')[0].split('?')[0]
  const match = cleanPath.match(/\.(png|jpe?g|webp|gif|svg|mp4|webm|mov)$/i)
  return match ? `.${match[1].toLowerCase()}` : '.png'
}

function normalizeDownloadFilename(suggestedName: string | undefined, url: string, mimeType = ''): string {
  const baseRaw = String(suggestedName || '')
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
  const fallbackStem = (() => {
    const seg = String(url || '').split('#')[0].split('?')[0].split('/').pop() || ''
    const cleaned = seg.replace(/[^A-Za-z0-9._-\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '')
    return cleaned || `klong-${Date.now()}`
  })()
  const candidate = baseRaw || fallbackStem
  if (/\.(png|jpe?g|webp|gif|svg|mp4|webm|mov|mp3|wav)$/i.test(candidate)) {
    return candidate
  }
  return `${candidate}${inferDownloadExtension(url, mimeType)}`
}

function triggerAnchorDownload(href: string, fileName: string, revokeAfterMs = 0) {
  const link = document.createElement('a')
  link.href = href
  link.download = fileName
  link.rel = 'noopener noreferrer'
  document.body.appendChild(link)
  link.click()
  if (revokeAfterMs > 0) {
    setTimeout(() => {
      link.remove()
      URL.revokeObjectURL(href)
    }, revokeAfterMs)
  } else {
    setTimeout(() => link.remove(), 1000)
  }
}

function tryCanvasImageBlob(url: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (/\.(mp4|webm|mov)(\?|$)/i.test(url)) {
      resolve(null)
      return
    }
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth || img.width
        canvas.height = img.naturalHeight || img.height
        const ctx = canvas.getContext('2d')
        if (!ctx || !canvas.width || !canvas.height) {
          resolve(null)
          return
        }
        ctx.drawImage(img, 0, 0)
        canvas.toBlob((blob) => resolve(blob || null), 'image/png')
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    // 外链图片需走同源代理，否则 canvas 被污染、toBlob 抛跨域错误
    img.src = mediaProxyUrl(url)
  })
}

async function downloadMediaFile(rawUrl: string, suggestedName?: string) {
  const url = String(rawUrl || '').trim()
  if (!url) return
  const initialName = normalizeDownloadFilename(suggestedName, url)

  if (url.startsWith('blob:') || url.startsWith('data:')) {
    triggerAnchorDownload(url, initialName)
    return
  }

  let parsedOrigin = ''
  try {
    parsedOrigin = new URL(url, window.location.origin).origin
  } catch {
    parsedOrigin = ''
  }

  if (parsedOrigin && parsedOrigin === window.location.origin) {
    triggerAnchorDownload(downloadHref(url), initialName)
    return
  }

  if (runtimeMode.value === 'local' && /^https?:\/\//i.test(url)) {
    const proxyHref = `/api/download-remote?url=${encodeURIComponent(url)}&name=${encodeURIComponent(initialName)}`
    triggerAnchorDownload(proxyHref, initialName)
    return
  }

  try {
    const res = await fetch(mediaFetchUrl(url), { mode: 'cors', credentials: 'omit' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const blob = await res.blob()
    const finalName = normalizeDownloadFilename(suggestedName, url, blob.type)
    const blobUrl = URL.createObjectURL(blob)
    triggerAnchorDownload(blobUrl, finalName, 60_000)
    return
  } catch {
    const canvasBlob = await tryCanvasImageBlob(url)
    if (canvasBlob) {
      const finalName = normalizeDownloadFilename(suggestedName, url, 'image/png')
      const blobUrl = URL.createObjectURL(canvasBlob)
      triggerAnchorDownload(blobUrl, finalName, 60_000)
      return
    }
    window.open(url, '_blank', 'noopener,noreferrer')
    showToast('info', '该外部存储未开放跨域直下，已在新标签页打开原文件（不会离开当前工作台）')
  }
}

function ratioShapeStyle(ratio: string) {
  const [wRaw, hRaw] = ratio.split(':').map(Number)
  const w = wRaw || 1
  const h = hRaw || 1
  const maxSide = 15
  if (w >= h) {
    return { width: `${maxSide}px`, height: `${Math.max(5, Math.round((maxSide * h) / w))}px` }
  }
  return { width: `${Math.max(5, Math.round((maxSide * w) / h))}px`, height: `${maxSide}px` }
}

const isGeminiModel = computed(() => imageModelProtocol(form.model) === 'gemini')
const activeImageRatio = computed(() => {
  if (form.aspect_ratio && IMAGE_RATIOS.includes(form.aspect_ratio)) return form.aspect_ratio
  return imageSizePreset(form.size || 'auto').ratio
})
const activeImageResolution = computed(() => {
  if (form.image_size && IMAGE_RESOLUTIONS.includes(form.image_size)) return form.image_size
  return imageSizePreset(form.size || 'auto').resolution
})

function applyQuickRatio(ratio: ImageRatio) {
  if (ratio === 'auto') {
    form.size = ''
    form.aspect_ratio = ''
    form.image_size = ''
    return
  }
  const res: ImageResolution = activeImageResolution.value === 'auto' ? '1K' : activeImageResolution.value as ImageResolution
  const preset = IMAGE_SIZE_PRESETS.find((p) => p.ratio === ratio && p.resolution === res)
  form.aspect_ratio = ratio
  form.image_size = res
  form.size = preset && preset.value !== 'auto' ? preset.value : ''
}

function applyQuickResolution(resolution: ImageResolution) {
  if (resolution === 'auto') {
    form.size = ''
    form.aspect_ratio = ''
    form.image_size = ''
    return
  }
  const ratio: ImageRatio = activeImageRatio.value === 'auto' ? '1:1' : activeImageRatio.value as ImageRatio
  const preset = IMAGE_SIZE_PRESETS.find((p) => p.ratio === ratio && p.resolution === resolution)
  form.aspect_ratio = ratio
  form.image_size = resolution
  form.size = preset && preset.value !== 'auto' ? preset.value : ''
}

const selectedSizeLabel = computed(() => {
  const ratio = activeImageRatio.value
  const res = activeImageResolution.value
  if (ratio === 'auto' || res === 'auto') return imageSizeLabel(form.size || 'auto')
  if (isGeminiModel.value) {
    const px = geminiImageSizePixels(ratio as ImageRatio, res as ImageResolution)
    return px || `${ratio} / ${res}`
  }
  return form.size || `${ratio} / ${res}`
})

const readyConnections = computed(() => connections.value.filter((c) => c.key_configured))

const allModels = computed(() => Array.from(new Set([
  ...(settingsStatus.keyring?.image_models || []),
  ...readyConnections.value.flatMap((c) => c.models || []),
  ...(hasAnyReadyKey.value && form.model ? [form.model] : []),
].filter((m) => Boolean(m) && !(String(m).toLowerCase().startsWith('gpt-') && !String(m).toLowerCase().startsWith('gpt-image-'))))))

const allVideoModels = computed(() => Array.from(new Set([
  ...(settingsStatus.keyring?.video_models || []),
  ...readyConnections.value.flatMap((c) => c.video_models || []),
  ...(hasAnyReadyKey.value && videoForm.model ? [videoForm.model] : []),
].filter(Boolean))))

const allAgentModels = computed(() => {
  const list = Array.from(new Set([
    ...(settingsStatus.keyring?.chat_models || []),
    ...readyConnections.value.flatMap((c) => c.chat_models || []),
    ...(hasAnyReadyKey.value && agentModel.value ? [agentModel.value] : []),
  ].filter(Boolean)))
  return list.sort((a, b) => {
    const aNoTool = a.toLowerCase() === 'gpt-6' || String(getCatalogModel(a)?.description || '').includes('不支持工具')
    const bNoTool = b.toLowerCase() === 'gpt-6' || String(getCatalogModel(b)?.description || '').includes('不支持工具')
    return Number(aNoTool) - Number(bNoTool)
  })
})

const SCOPED_MODEL_SEP = '::'

function encodeScopedModel(connectionId: string, model: string): string {
  return connectionId && model ? `${connectionId}${SCOPED_MODEL_SEP}${model}` : model
}

function decodeScopedModel(raw: string | number): { connectionId: string; model: string } {
  const str = String(raw || '').trim()
  const idx = str.indexOf(SCOPED_MODEL_SEP)
  if (idx > 0) {
    return {
      connectionId: str.slice(0, idx),
      model: str.slice(idx + SCOPED_MODEL_SEP.length),
    }
  }
  return { connectionId: '', model: str }
}

function connectionGroupLabel(conn: ConnectionProfile): string {
  // 只用用户自己起的名称，不回退到网关分组名（避免把 Codex Pro 之类内部代号暴露给客户）
  return String(conn.name || '').trim() || '默认密钥'
}

function resolveScopedModelValue(connectionId: string, model: string, options: SelectOption[]): string {
  if (!model) return ''
  if (connectionId) {
    const exact = encodeScopedModel(connectionId, model)
    if (options.some((o) => String(o.value) === exact)) return exact
  }
  const activeId = settingsStatus.active_connection_id || ''
  if (activeId) {
    const activeExact = encodeScopedModel(activeId, model)
    if (options.some((o) => String(o.value) === activeExact)) return activeExact
  }
  const firstMatch = options.find((o) => o.label === model || String(o.value) === model)
  if (firstMatch) return String(firstMatch.value)
  return encodeScopedModel(connectionId, model)
}

function buildGroupedModelOptions(kind: 'image' | 'video' | 'chat'): SelectOption[] {
  const items: SelectOption[] = []
  // 还没配置密钥时，展示平台预置模型清单，让用户先看到能选什么
  if (!readyConnections.value.length && presetModels.length) {
    const seenPreset = new Set<string>()
    for (const model of presetModels) {
      if (seenPreset.has(model)) continue
      if (classifyModelKind(model) !== kind) continue
      seenPreset.add(model)
      items.push({ value: model, label: model, group: '平台预置' })
    }
    return items
  }
  for (const conn of readyConnections.value) {
    const groupLabel = connectionGroupLabel(conn)
    let models: string[] = []
    if (kind === 'image') {
      models = (conn.models || []).filter((m) => (
        Boolean(m) && !(String(m).toLowerCase().startsWith('gpt-') && !String(m).toLowerCase().startsWith('gpt-image-'))
      ))
    } else if (kind === 'video') {
      models = (conn.video_models || []).filter(Boolean)
    } else {
      models = [...(conn.chat_models || []).filter(Boolean)].sort((a, b) => {
        const aNoTool = a.toLowerCase() === 'gpt-6' || String(getCatalogModel(a)?.description || '').includes('不支持工具')
        const bNoTool = b.toLowerCase() === 'gpt-6' || String(getCatalogModel(b)?.description || '').includes('不支持工具')
        return Number(aNoTool) - Number(bNoTool)
      })
    }
    const seenInConn = new Set<string>()
    for (const m of models) {
      if (seenInConn.has(m)) continue
      seenInConn.add(m)
      items.push({
        value: encodeScopedModel(conn.id, m),
        label: m,
        group: groupLabel,
        groupId: conn.id,
      })
    }
  }
  return items
}

const imageModelSelectOptions = computed(() => buildGroupedModelOptions('image'))
const videoModelSelectOptions = computed(() => buildGroupedModelOptions('video'))
const agentModelSelectOptions = computed(() => buildGroupedModelOptions('chat'))

// 未配置密钥时，默认选中平台预置的第一个模型，让用户一进来就能看到具体模型
watch(agentModelSelectOptions, (options) => {
  if (readyConnections.value.length || agentModel.value || !options.length) return
  const preferred = options.find((o) => o.label === 'gpt-6.2-sol') || options[0]
  agentModel.value = String(preferred.label || '')
}, { immediate: true })

watch(imageModelSelectOptions, (options) => {
  if (readyConnections.value.length || form.model || !options.length) return
  form.model = String(options[0].label || '')
  normalizeModel()
}, { immediate: true })

const agentEngineSelectOptions = computed<SelectOption[]>(() => (
  agentRuntimes.value.map((rt) => ({
    value: rt.id,
    label: rt.id === 'agy' ? 'Antigravity' : rt.name,
    badge: rt.badge || (rt.id === 'api' ? '内置联网' : (rt.available ? '已就绪' : '待连接')),
    sublabel: rt.id === 'api'
      ? '联网搜索 / 读网页 / 创作工具'
      : (rt.available
        ? '本机已就绪 / 支持切换模型与思考档位'
        : '点击复制 AI 自动配置文案或一键安装'),
  }))
))

const localCliRuntimes = computed<AgentRuntimeInfo[]>(() => (
  agentRuntimes.value.filter((r) => r.id !== 'api')
))

const activeCliRuntime = computed<AgentRuntimeInfo | null>(() => (
  agentRuntimes.value.find((r) => r.id === agentEngine.value) || null
))

const cliModelSelectOptions = computed<SelectOption[]>(() => {
  const rt = activeCliRuntime.value
  const models = rt?.models || []
  const opts: SelectOption[] = models.map((m) => ({
    value: m.id,
    label: m.label || m.id,
    badge: m.id === rt?.default_model ? '默认' : undefined,
  }))
  if (cliAgentModel.value && !opts.some((o) => String(o.value) === cliAgentModel.value)) {
    opts.unshift({
      value: cliAgentModel.value,
      label: cliAgentModel.value,
      badge: '自定义',
    })
  }
  return opts
})

const EFFORT_META: Record<string, { label: string; short: string; sublabel: string }> = {
  auto: { label: '思考: 自动', short: '', sublabel: '跟随模型默认推理策略' },
  low: { label: '思考: 低', short: '思考: 低', sublabel: '轻量快速推理' },
  medium: { label: '思考: 中', short: '思考: 中', sublabel: '均衡思考深度' },
  high: { label: '思考: 高', short: '思考: 高', sublabel: '深度逻辑推理' },
  xhigh: { label: '思考: 超高', short: '思考: 超高', sublabel: '高强度复杂推理' },
  max: { label: '思考: 极致', short: '思考: 极致', sublabel: '最大推理预算' },
  ultra: { label: '思考: Ultra', short: '思考: Ultra', sublabel: '旗舰满血深度思考' },
}

const reasoningEffortSelectOptions = computed<SelectOption[]>(() => {
  let keys: string[] = ['auto', 'low', 'medium', 'high', 'xhigh']
  if (agentEngine.value !== 'api') {
    const rt = activeCliRuntime.value
    const curModelObj = (rt?.models || []).find((m) => m.id === cliAgentModel.value)
    const modelEfforts = curModelObj?.efforts?.length
      ? curModelObj.efforts
      : (agentEngine.value === 'codex' ? ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] : ['low', 'medium', 'high', 'max'])
    keys = ['auto', ...modelEfforts.filter((k) => k !== 'auto')]
  }
  return keys.map((k) => {
    const meta = EFFORT_META[k] || { label: `思考: ${k}`, short: `思考: ${k}`, sublabel: '' }
    return {
      value: k,
      label: meta.label,
      badge: k === 'auto' ? undefined : k,
    }
  })
})

const agentSetupTabOptions = computed<TabOption<AgentSetupTabId>[]>(() => [
  { value: 'all', label: '全部一键配齐', icon: 'lucide:layers' },
  { value: 'agy', label: 'Antigravity', dot: Boolean(agentRuntimes.value.find((r) => r.id === 'agy')?.available) },
  { value: 'codex', label: 'Codex', dot: Boolean(agentRuntimes.value.find((r) => r.id === 'codex')?.available) },
  { value: 'claude', label: 'Claude Code', dot: Boolean(agentRuntimes.value.find((r) => r.id === 'claude')?.available) },
])

const selectedSetupRuntime = computed<AgentRuntimeInfo | null>(() => {
  if (agentSetupTab.value === 'all') return null
  return agentRuntimes.value.find((r) => r.id === agentSetupTab.value) || null
})

const currentSetupPromptText = computed(() => {
  const tab = agentSetupTab.value
  if (agentSetupPrompts[tab]) return agentSetupPrompts[tab]
  if (tab !== 'all') {
    const rt = agentRuntimes.value.find((r) => r.id === tab)
    if (rt?.ai_setup_prompt) return rt.ai_setup_prompt
  }
  const apiRt = agentRuntimes.value.find((r) => r.id === 'api')
  return apiRt?.ai_setup_prompt || '请帮我在本机配置 Antigravity / Codex / Claude Code 命令行桥接器，并将 image-studio Skill 挂载到全局技能目录。'
})

function agentDisplayName(engineRaw?: string): string {
  const id = String(engineRaw || 'api').toLowerCase()
  if (id === 'codex') return 'Codex'
  if (id === 'claude') return 'Claude Code'
  if (id === 'agy') return 'Antigravity'
  return 'aikunAI Agent'
}

function cleanMsgModelLabel(rawModel?: string): string {
  const m = String(rawModel || '').trim()
  if (!m || m === 'native' || m === 'default') return ''
  const low = m.toLowerCase()
  if (low.includes('codex-cli') || low.includes('claude-code') || m.includes('内置')) return ''
  return m
}

function formatEffortShort(effortRaw?: string): string {
  const k = String(effortRaw || '').trim().toLowerCase()
  if (!k || k === 'auto' || k === 'default') return ''
  return EFFORT_META[k]?.short || `思考: ${k}`
}

function syncCliModelAndEffort(engineId: AgentEngineId) {
  if (engineId === 'api') {
    agentReasoningEffort.value = effortByEngine.api || 'auto'
    return
  }
  const rt = agentRuntimes.value.find((r) => r.id === engineId)
  const models = rt?.models || []
  const savedModel = cliModelByEngine[engineId] || ''
  const validSaved = savedModel && (!models.length || models.some((m) => m.id === savedModel)) ? savedModel : ''
  if (savedModel && !validSaved) {
    delete cliModelByEngine[engineId]
    try { window.localStorage.setItem(cliModelsStorageKey, JSON.stringify(cliModelByEngine)) } catch {}
  }
  const nextModel = validSaved || rt?.default_model || models[0]?.id || ''
  cliAgentModel.value = nextModel

  const matchedModel = models.find((m) => m.id === nextModel)
  const allowedEfforts = matchedModel?.efforts?.length
    ? matchedModel.efforts
    : (engineId === 'codex' ? ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] : ['low', 'medium', 'high', 'xhigh', 'max'])
  const savedEffort = effortByEngine[engineId] || ''
  if (savedEffort && (savedEffort === 'auto' || allowedEfforts.includes(savedEffort))) {
    agentReasoningEffort.value = savedEffort
  } else {
    const defEf = String(rt?.default_effort || matchedModel?.default_effort || 'auto').toLowerCase()
    agentReasoningEffort.value = (defEf === 'auto' || allowedEfforts.includes(defEf)) ? defEf : 'auto'
  }
}

function onPickCliAgentModel(nextModelRaw: string) {
  const m = String(nextModelRaw || '').trim()
  if (!m) return
  cliAgentModel.value = m
  if (agentEngine.value !== 'api') {
    cliModelByEngine[agentEngine.value] = m
    try { window.localStorage.setItem(cliModelsStorageKey, JSON.stringify(cliModelByEngine)) } catch {}
    const rt = activeCliRuntime.value
    const matched = (rt?.models || []).find((item) => item.id === m)
    if (matched?.efforts?.length && agentReasoningEffort.value !== 'auto' && !matched.efforts.includes(agentReasoningEffort.value)) {
      const fallbackEf = matched.default_effort && matched.efforts.includes(matched.default_effort)
        ? matched.default_effort
        : matched.efforts[matched.efforts.length - 1]
      agentReasoningEffort.value = fallbackEf || 'auto'
    }
  }
}

function onPickReasoningEffort(nextEffortRaw: string) {
  const ef = String(nextEffortRaw || 'auto').trim().toLowerCase() || 'auto'
  agentReasoningEffort.value = ef
  effortByEngine[agentEngine.value] = ef
  try { window.localStorage.setItem(agentEffortStorageKey, JSON.stringify(effortByEngine)) } catch {}
}

function openAgentSetupModal(tab: AgentSetupTabId | string = 'all') {
  const normTab: AgentSetupTabId = (['all', 'agy', 'codex', 'claude'].includes(tab) ? tab : 'all') as AgentSetupTabId
  agentSetupTab.value = normTab
  copiedSetupPrompt.value = false
  if (normTab !== 'all') {
    const rt = agentRuntimes.value.find((r) => r.id === normTab)
    cliCustomPathDraft.value = String(rt?.custom_path || '')
  } else {
    cliCustomPathDraft.value = ''
  }
  agentSetupOpen.value = true
}

function onSwitchAgentSetupTab(nextTab: AgentSetupTabId) {
  agentSetupTab.value = nextTab
  copiedSetupPrompt.value = false
  if (nextTab !== 'all') {
    const rt = agentRuntimes.value.find((r) => r.id === nextTab)
    cliCustomPathDraft.value = String(rt?.custom_path || '')
  }
}

async function copyAiSetupPrompt() {
  const text = currentSetupPromptText.value
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    copiedSetupPrompt.value = true
    showToast('success', '已复制配置指令！直接粘贴发给 AI 对话框即可自动配好')
    setTimeout(() => {
      copiedSetupPrompt.value = false
    }, 2400)
  } catch {
    showToast('error', '复制失败，请手动选中文本复制')
  }
}

function openCliEngineSetup(engineId: string) {
  openAgentSetupModal(engineId)
}

function onPickAgentEngine(nextId: string) {
  const normalized = (['api', 'codex', 'claude', 'agy'].includes(nextId) ? nextId : 'api') as AgentEngineId
  if (normalized === 'api') {
    agentEngine.value = 'api'
    syncCliModelAndEffort('api')
    try { window.localStorage.setItem(agentEngineStorageKey, 'api') } catch {}
    return
  }
  const rt = agentRuntimes.value.find((r) => r.id === normalized)
  if (!rt || !rt.available) {
    openAgentSetupModal(normalized)
    return
  }
  agentEngine.value = normalized
  syncCliModelAndEffort(normalized)
  try { window.localStorage.setItem(agentEngineStorageKey, normalized) } catch {}
  showToast('info', `已切换至 ${agentDisplayName(normalized)}${cliAgentModel.value ? ` (${cliAgentModel.value})` : ''}`)
}

async function refreshAllCliRuntimes() {
  if (probingCliRuntimes.value) return
  try {
    probingCliRuntimes.value = true
    const data = await api('/api/agent/runtimes?refresh=1')
    if (Array.isArray(data?.runtimes)) {
      agentRuntimes.value = localCliEnabled ? data.runtimes : (data.runtimes || []).filter((r: AgentRuntimeInfo) => r.id === 'api')
      if (data.setup_prompts && typeof data.setup_prompts === 'object') {
        Object.assign(agentSetupPrompts, data.setup_prompts)
      }
      syncCliModelAndEffort(agentEngine.value)
      const readyNames = agentRuntimes.value.filter((r) => r.id !== 'api' && r.available).map((r) => agentDisplayName(String(r.id)))
      showToast('success', readyNames.length ? `检测完成，已就绪：${readyNames.join(' / ')}` : '检测完成，暂未发现新增 CLI')
    }
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    probingCliRuntimes.value = false
  }
}

async function saveAndDetectCliEngine() {
  const target = selectedSetupRuntime.value
  if (!target || probingCliRuntimes.value) return
  try {
    probingCliRuntimes.value = true
    const data = await api('/api/agent/runtimes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [target.id]: cliCustomPathDraft.value.trim() }),
    })
    if (Array.isArray(data?.runtimes)) {
      agentRuntimes.value = localCliEnabled ? data.runtimes : (data.runtimes || []).filter((r: AgentRuntimeInfo) => r.id === 'api')
      if (data.setup_prompts && typeof data.setup_prompts === 'object') {
        Object.assign(agentSetupPrompts, data.setup_prompts)
      }
      const refreshed = agentRuntimes.value.find((r) => r.id === target.id) || null
      if (refreshed?.available) {
        agentEngine.value = refreshed.id as AgentEngineId
        syncCliModelAndEffort(agentEngine.value)
        try { window.localStorage.setItem(agentEngineStorageKey, refreshed.id) } catch {}
        agentSetupOpen.value = false
        showToast('success', `已连接 ${agentDisplayName(String(refreshed.id))}`)
      } else {
        showToast('warning', `暂未检测到可用的 ${agentDisplayName(String(target.id))} 命令行桥接器`)
      }
    }
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    probingCliRuntimes.value = false
  }
}

async function installAndConnectCliEngine() {
  const target = selectedSetupRuntime.value
  if (!target || installingCliRuntime.value) return
  try {
    installingCliRuntime.value = true
    const data = await api('/api/agent/runtimes/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: target.id }),
    })
    if (Array.isArray(data?.runtimes)) {
      agentRuntimes.value = localCliEnabled ? data.runtimes : (data.runtimes || []).filter((r: AgentRuntimeInfo) => r.id === 'api')
      if (data.setup_prompts && typeof data.setup_prompts === 'object') {
        Object.assign(agentSetupPrompts, data.setup_prompts)
      }
      const refreshed = agentRuntimes.value.find((r) => r.id === target.id) || null
      if (refreshed?.available) {
        agentEngine.value = refreshed.id as AgentEngineId
        syncCliModelAndEffort(agentEngine.value)
        try { window.localStorage.setItem(agentEngineStorageKey, refreshed.id) } catch {}
        agentSetupOpen.value = false
        showToast('success', `已自动安装并连接 ${agentDisplayName(String(refreshed.id))}`)
      } else {
        showToast('warning', `${agentDisplayName(String(target.id))} 安装完成但尚未在 PATH 中就绪，请点击重新检测`)
      }
    }
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    installingCliRuntime.value = false
  }
}

const IMAGE_MODEL_STORAGE_KEY = 'image-studio:preferred-image-model:v2'

function onPickScopedImageModel(raw: string | number) {
  const { connectionId, model } = decodeScopedModel(raw)
  if (connectionId) form.connection_id = connectionId
  form.model = model
  if (model) {
    try { localStorage.setItem(IMAGE_MODEL_STORAGE_KEY, model) } catch {}
  }
  normalizeModel()
}

function onPickScopedVideoModel(raw: string | number) {
  const { connectionId, model } = decodeScopedModel(raw)
  if (connectionId) videoForm.connection_id = connectionId
  videoForm.model = model
  normalizeVideoModel()
}

function onPickScopedAgentModel(raw: string | number) {
  const { connectionId, model } = decodeScopedModel(raw)
  if (connectionId) agentConnectionId.value = connectionId
  agentModel.value = model
}

const hasFilters = computed(() => Boolean(filters.keyword.trim() || filters.source !== 'all' || filters.category !== 'all'))
const galleryActionBusy = computed(() => galleryMutationBusy.value || galleryArchiveBusy.value)
const gallerySelectionCount = computed(() => gallerySelectedIds.size)
const galleryPageSelected = computed(() => galleryItems.value.length > 0 && galleryItems.value.every((i) => gallerySelectedIds.has(i.id)))

const inspectorEntries = computed<InspectorEntry[]>(() => {
  const msgs = activeAgentSession.value?.messages
  if (!Array.isArray(msgs) || !msgs.length) return []
  const list: InspectorEntry[] = []
  let latestUserPrompt = ''
  for (const m of msgs) {
    if (m.role === 'user') {
      latestUserPrompt = String(m.content || '').trim()
      continue
    }
    const calls = Array.isArray(m.tool_calls) ? m.tool_calls : []
    const jobs = Array.isArray(m.jobs) ? m.jobs : []
    if (calls.length) {
      let jobCursor = 0
      calls.forEach((tc: Record<string, any>, idx: number) => {
        const outJobId = tc?.output?.job_id || ''
        let matchedJob = outJobId ? jobs.find((j: any) => j.id === outJobId) : null
        if (!matchedJob && (tc?.name === 'generate_image' || tc?.name === 'generate_video') && jobs[jobCursor]) {
          matchedJob = jobs[jobCursor]
          jobCursor += 1
        }
        list.push({
          key: `${m.id}-tc-${idx}`,
          callId: String(tc?.id || ''),
          msgId: String(m.id || ''),
          userPrompt: latestUserPrompt,
          agentModel: String(m.model || activeAgentSession.value?.model || ''),
          thinkingSeconds: Number(m.thinking_seconds || 0),
          toolName: String(tc?.name || 'tool'),
          toolStatus: String(tc?.status || (tc?.output?.error ? 'error' : 'done')),
          toolArgs: tc?.arguments || {},
          toolOutput: tc?.output || null,
          jobRef: matchedJob || null,
        })
      })
    } else if (jobs.length) {
      jobs.forEach((jref: Record<string, any>, idx: number) => {
        list.push({
          key: `${m.id}-job-${idx}`,
          callId: String(jref.id || ''),
          msgId: String(m.id || ''),
          userPrompt: latestUserPrompt,
          agentModel: String(m.model || activeAgentSession.value?.model || ''),
          thinkingSeconds: Number(m.thinking_seconds || 0),
          toolName: jref.media_type === 'video' ? 'generate_video' : 'generate_image',
          toolStatus: 'done',
          toolArgs: { prompt: jref.prompt, model: jref.model },
          toolOutput: { ok: true, job_id: jref.id, model: jref.model },
          jobRef: jref,
        })
      })
    }
  }
  return list
})

const hasRunningInspectorJob = computed(() => (
  inspectorEntries.value.some((e) => {
    if (e.toolStatus === 'awaiting_approval') return true
    const jid = e.jobRef?.id || e.toolOutput?.job_id || ''
    const j = jid ? agentJobsById[jid] : null
    return e.toolStatus === 'running' || ['queued', 'running'].includes(String(j?.status || ''))
  })
))

watch(
  () => [activeAgentSession.value?.id || '', inspectorEntries.value.length] as const,
  ([newSid, newLen], [oldSid, oldLen]) => {
    if (!newLen) {
      agentInspectorOpen.value = false
      agentInspectorIndex.value = 0
      return
    }
    if (newSid !== oldSid) {
      agentInspectorIndex.value = newLen - 1
      agentInspectorOpen.value = true
    } else if (newLen > (oldLen || 0)) {
      agentInspectorIndex.value = newLen - 1
      agentInspectorOpen.value = true
    } else if (agentInspectorIndex.value >= newLen) {
      agentInspectorIndex.value = newLen - 1
    }
  },
)

function focusInspectorTool(msgId: string, toolIdx: number) {
  const key = `${msgId}-tc-${toolIdx}`
  const found = inspectorEntries.value.findIndex((e) => e.key === key)
  if (found >= 0) agentInspectorIndex.value = found
  agentInspectorOpen.value = true
}

function openInspectorInWorkbench(entry: InspectorEntry) {
  const promptText = String(entry.jobRef?.prompt || entry.toolArgs?.prompt || '').trim()
  mobileStudioPane.value = 'controls'
  if (entry.toolName === 'generate_video') {
    videoForm.prompt = promptText
    void switchView('video')
  } else {
    form.prompt = promptText
    void switchView('create')
  }
}

function primeVideoThumb(event: Event) {
  const el = event.target as HTMLVideoElement | null
  if (el && el.paused && el.currentTime < 0.1 && Number.isFinite(el.duration) && el.duration > 0.2) {
    try { el.currentTime = 0.2 } catch {}
  }
}

function extractJobProgressPercent(targetJob: Record<string, any> | null | undefined): number {
  const raw = targetJob?.progress
  if (!Array.isArray(raw)) return 0
  for (let i = raw.length - 1; i >= 0; i -= 1) {
    const line = String(raw[i] || '')
    if (line.startsWith('[downloading]')) return 98
    const match = line.match(/progress=(\d+(?:\.\d+)?)%/)
    if (match) {
      const pct = Math.round(Number(match[1]))
      if (Number.isFinite(pct) && pct >= 0) return Math.min(99, pct)
    }
  }
  return 0
}

function syncReplacedSessionJobInMemory(oldJobId: string, created: Job) {
  if (!oldJobId || !activeAgentSession.value?.messages) return
  for (const m of activeAgentSession.value.messages) {
    if (Array.isArray(m.jobs)) {
      for (const jref of m.jobs) {
        if (jref?.id === oldJobId) {
          jref.id = created.id
          jref.model = created.model
        }
      }
    }
    if (Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        if (tc?.output?.job_id === oldJobId) {
          tc.output.job_id = created.id
          tc.output.model = created.model
          tc.output.status = created.status
        }
      }
    }
  }
}

async function resumeFailedAgentVideoJob(jref: Record<string, any>, failedJob: Record<string, any>) {
  const oldJobId = String(failedJob?.id || jref?.id || '')
  const resumeTaskId = String(failedJob?.remote_task_id || '').trim()
  const promptText = String(failedJob?.prompt || jref?.prompt || '').trim()
  if (!oldJobId || !resumeTaskId || !promptText || rerunningInspectorJob.value) return
  try {
    rerunningInspectorJob.value = true
    const targetModel = String(failedJob?.model || jref?.model || videoForm.model || allVideoModels.value[0] || 'seedance2.5')
    const spec = videoModelSpec(targetModel)
    const rawRatio = String(failedJob?.aspect_ratio || '')
    const ratio = spec.ratios.includes(rawRatio) ? rawRatio : (spec.ratios[0] || '16:9')
    const rawRes = String(failedJob?.resolution || '')
    const res = spec.resolutions.includes(rawRes) ? rawRes : (spec.resolutions.includes('720p') ? '720p' : spec.resolutions[0])
    const sec = Math.max(spec.min_seconds, Math.min(spec.max_seconds, Number(failedJob?.seconds || spec.default_seconds)))
    const created: Job = await api('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        media_type: 'video',
        model: targetModel,
        prompt: promptText,
        aspect_ratio: ratio,
        resolution: res,
        seconds: sec,
        resume_task_id: resumeTaskId,
        filename: 'agent-video',
        ...(activeAgentSession.value?.id ? { session_id: activeAgentSession.value.id, replace_job_id: oldJobId } : {}),
      }),
    })
    agentJobsById[created.id] = created
    syncReplacedSessionJobInMemory(oldJobId, created)
    upsertJobHistory(created)
    startPollingJob(created.id)
    showToast('success', '已连接云端任务续取成片（免重复扣费）')
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    rerunningInspectorJob.value = false
  }
}

async function rerunInspectorEntry(entry: InspectorEntry) {
  const existingJobId = String(entry.jobRef?.id || entry.toolOutput?.job_id || '')
  const prevJob = existingJobId ? agentJobsById[existingJobId] : null
  const promptText = String(prevJob?.prompt || entry.jobRef?.prompt || entry.toolArgs?.prompt || '').trim()
  if (!promptText || rerunningInspectorJob.value) return
  try {
    rerunningInspectorJob.value = true
    let created: Job
    let resumed = false
    if (entry.toolName === 'generate_video') {
      const resumeTaskId = prevJob?.status === 'failed' && prevJob?.remote_task_id
        ? String(prevJob.remote_task_id).trim()
        : ''
      resumed = Boolean(resumeTaskId)
      const targetModel = String(
        prevJob?.model
        || entry.toolOutput?.model
        || entry.toolArgs?.model
        || videoForm.model
        || allVideoModels.value[0]
        || 'seedance2.5',
      )
      const spec = videoModelSpec(targetModel)
      const rawRatio = String(prevJob?.aspect_ratio || entry.toolOutput?.aspect_ratio || entry.toolArgs?.aspect_ratio || '')
      const ratio = spec.ratios.includes(rawRatio) ? rawRatio : (spec.ratios[0] || '16:9')
      const rawRes = String(prevJob?.resolution || entry.toolOutput?.resolution || entry.toolArgs?.resolution || '')
      const res = spec.resolutions.includes(rawRes) ? rawRes : (spec.resolutions.includes('720p') ? '720p' : spec.resolutions[0])
      const sec = Math.max(
        spec.min_seconds,
        Math.min(spec.max_seconds, Number(prevJob?.seconds || entry.toolOutput?.seconds || entry.toolArgs?.seconds || spec.default_seconds)),
      )
      const targetConnId = String(
        prevJob?.connection_id
        || entry.toolOutput?.connection_id
        || entry.toolArgs?.connection_id
        || videoForm.connection_id
        || '',
      )
      created = await api('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          media_type: 'video',
          project_id: activeProjectId.value,
          model: targetModel,
          ...(targetConnId ? { connection_id: targetConnId } : {}),
          prompt: promptText,
          aspect_ratio: ratio,
          resolution: res,
          seconds: sec,
          filename: 'agent-video',
          ...(resumeTaskId ? { resume_task_id: resumeTaskId } : {}),
          ...(activeAgentSession.value?.id && existingJobId
            ? { session_id: activeAgentSession.value.id, replace_job_id: existingJobId }
            : {}),
        }),
      })
    } else {
      const targetModel = String(
        prevJob?.model
        || entry.toolOutput?.model
        || entry.toolArgs?.model
        || form.model
        || allModels.value[0]
        || 'gpt-image-2',
      )
      const targetConnId = String(
        prevJob?.connection_id
        || entry.toolOutput?.connection_id
        || entry.toolArgs?.connection_id
        || form.connection_id
        || '',
      )
      created = await api('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          media_type: 'image',
          model: targetModel,
          ...(targetConnId ? { connection_id: targetConnId } : {}),
          prompt: promptText,
          size: String(prevJob?.size || '1024x1024'),
          count: Math.max(1, Number(prevJob?.count || entry.toolArgs?.count || 1)),
          concurrency: 1,
          filename: 'agent-image',
          ...(activeAgentSession.value?.id && existingJobId
            ? { session_id: activeAgentSession.value.id, replace_job_id: existingJobId }
            : {}),
        }),
      })
    }
    agentJobsById[created.id] = created
    if (existingJobId) syncReplacedSessionJobInMemory(existingJobId, created)
    if (entry.jobRef) {
      entry.jobRef.id = created.id
      entry.jobRef.model = created.model
    }
    if (entry.toolOutput) {
      entry.toolOutput.job_id = created.id
      entry.toolOutput.model = created.model
      entry.toolOutput.status = created.status
    }
    upsertJobHistory(created)
    startPollingJob(created.id)
    showToast('success', resumed ? '已连接云端任务续取成片（免重复扣费）' : `已使用 ${created.model} 重新提交任务`)
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    rerunningInspectorJob.value = false
  }
}

// Agent Helpers (Sidebar, Thinking, Markdown Prose, Tool Badges)
function toggleAgentSidebar() {
  agentSidebarOpen.value = !agentSidebarOpen.value
  try { window.localStorage.setItem(sidebarStorageKey, agentSidebarOpen.value ? '1' : '0') } catch {}
}

function isThinkExpanded(msg: Record<string, any>) {
  if (msg.id in thinkExpandedMap) return thinkExpandedMap[msg.id]
  return msg.status === 'streaming' && !msg.thinking_done
}

function toggleThink(msg: Record<string, any>) {
  if (!msg.thinking) return
  thinkExpandedMap[msg.id] = !isThinkExpanded(msg)
}

function toggleAgentApprovalMode() {
  agentApprovalMode.value = agentApprovalMode.value === 'manual' ? 'auto' : 'manual'
  try { window.localStorage.setItem(approvalStorageKey, agentApprovalMode.value) } catch {}
  showToast('info', agentApprovalMode.value === 'auto' ? '已切换为自动执行工具（免询问）' : '已切换为手动审批（执行前可选模型与参数）')
}

async function handleApproveToolCall(payload: { callId: string; decision: 'approve' | 'reject'; arguments: Record<string, any>; switchToAuto: boolean }) {
  const sid = activeAgentSession.value?.id
  if (!sid || approvingToolCall.value) return
  try {
    approvingToolCall.value = true
    if (payload.switchToAuto) {
      agentApprovalMode.value = 'auto'
      try { window.localStorage.setItem(approvalStorageKey, 'auto') } catch {}
    }
    const sess = await api(`/api/agent/sessions/${sid}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        call_id: payload.callId,
        decision: payload.decision,
        arguments: payload.arguments,
        auto_approve: payload.switchToAuto || agentApprovalMode.value === 'auto',
      }),
    })
    activeAgentSession.value = sess
    for (const msg of sess.messages || []) {
      for (const jref of msg.jobs || []) {
        if (jref.id) void refreshAgentJobCard(jref.id)
      }
    }
    if (sess.status === 'running') {
      sendingAgent.value = true
      void pollAgentSession(sid)
    } else {
      sendingAgent.value = false
      await Promise.all([loadAgentSessions(), loadJobHistory(true), loadBoardAssets()])
    }
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    approvingToolCall.value = false
  }
}

function formatToolCallSummary(tc: Record<string, any>) {
  const name = String(tc?.name || '')
  const args = tc?.arguments || {}
  const st = String(tc?.status || '')
  if (name === 'web_search') {
    const q = String(args?.query || '').trim().slice(0, 22)
    const cnt = Number(tc?.output?.count ?? tc?.output?.results?.length ?? 0)
    if (st === 'running') return q ? `正在联网搜索「${q}」…` : '正在实时联网搜索…'
    if (st === 'error') return `联网搜索异常`
    return q ? `已联网搜索「${q}」${cnt ? ` (${cnt} 条)` : ''}` : `已完成联网搜索${cnt ? ` (${cnt} 条)` : ''}`
  }
  if (name === 'fetch_webpage') {
    const u = String(tc?.output?.title || args?.url || '').trim().slice(0, 24)
    if (st === 'running') return `正在读取网页正文…`
    if (st === 'error') return `网页读取失败`
    return u ? `已读取网页：${u}` : '已读取网页正文'
  }
  if (name === 'search_prompt_library') {
    const kw = String(args?.keyword || '').trim().slice(0, 18)
    const cnt = Number(tc?.output?.count ?? tc?.output?.prompts?.length ?? 0)
    if (st === 'running') return `正在检索词库模板…`
    return kw ? `已检索词库「${kw}」(${cnt} 条)` : `已检索内置词库 (${cnt} 条)`
  }
  const label = name === 'generate_image'
    ? '生图工具'
    : name === 'generate_video'
      ? '视频生成工具'
      : name === 'list_studio_assets'
        ? '作品检索工具'
        : name === 'command_execution' || name === 'Bash' || name === 'run_command'
          ? '终端命令'
          : (name || '工作台工具')
  if (st === 'awaiting_approval') return `待确认${label}模型与参数`
  if (st === 'rejected') return `已取消${label}调用`
  if (st === 'running') return `正在调用${label}…`
  if (st === 'error') return `${label}异常：${tc?.output?.error || '调用未成功'}`
  const fmt = String(args?.output_format || tc?.output?.output_format || '').toUpperCase()
  const targetModel = tc?.output?.model || args?.model || ''
  const suffix = [targetModel, fmt && fmt !== 'AUTO' ? fmt : ''].filter(Boolean).join(' / ')
  return suffix ? `已调用${label} (${suffix})` : `已调用${label}`
}

async function onProseClick(event: MouseEvent) {
  const target = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('.ka-md-copy-btn')
  if (!target) return
  const encoded = target.getAttribute('data-copy-code') || ''
  if (!encoded) return
  try {
    await navigator.clipboard.writeText(decodeURIComponent(encoded))
    const prev = target.textContent
    target.textContent = '已复制'
    setTimeout(() => {
      if (target.textContent === '已复制') target.textContent = prev || '复制'
    }, 1600)
  } catch {}
}

function assetById(id: string) {
  return uploadedAgentAssets[id] || boardAssets.value.find((a) => a.id === id)
}

function retryFailedAgentJob(jref: Record<string, any>) {
  if (jref.media_type === 'video') {
    videoForm.prompt = String(jref.prompt || '')
    void switchView('video')
  } else {
    form.prompt = String(jref.prompt || '')
    void switchView('create')
  }
}

// Runtime
async function getRuntime() {
  if (studioRuntime) return studioRuntime
  runtimePromise ||= createStudioRuntime(token)
  studioRuntime = await runtimePromise
  runtimeMode.value = studioRuntime.mode
  return studioRuntime
}

async function api(path: string, options: RequestInit = {}) {
  return (await getRuntime()).request(path, options)
}

function syncSelectedModels() {
  if (!hasAnyReadyKey.value) {
    // 还没配密钥：不清空，落到平台预置模型，保证用户能看到并选择具体模型
    agentConnectionId.value = ''
    form.connection_id = ''
    videoForm.connection_id = ''
    videoForm.model = ''
    const presetChat = agentModelSelectOptions.value
    const presetImage = imageModelSelectOptions.value
    const preferredImage = presetImage.find((o) => o.label === 'gpt-image-2.6-sunburst')
      || presetImage.find((o) => o.label === 'gpt-image-2.6')
      || presetImage[0]
    const preferredPresetChat = presetChat.find((o) => o.label === 'gpt-6.2-sol') || presetChat[0]
    agentModel.value = preferredPresetChat ? String(preferredPresetChat.label || '') : ''
    form.model = preferredImage ? String(preferredImage.label || '') : ''
    if (form.model) normalizeModel()
    return
  }

  const imgOpts = imageModelSelectOptions.value
  let savedImageModel = ''
  try { savedImageModel = String(localStorage.getItem(IMAGE_MODEL_STORAGE_KEY) || '').trim() } catch {}

  if (defaultImageModel && !savedImageModel) {
    // 平台指定了默认生图模型：用户没手动选过时，一律用它（不依赖模型列表顺序，列表里没有也照用）
    const hit = imgOpts.find((o) => o.label === defaultImageModel)
    form.connection_id = hit?.groupId || form.connection_id
    form.model = defaultImageModel
    normalizeModel()
  } else if (imgOpts.length) {
    const exactHit = form.model && imgOpts.find((o) => (
      (form.connection_id && String(o.value) === encodeScopedModel(form.connection_id, form.model))
      || (!form.connection_id && o.label === form.model)
    ))
    if (exactHit) {
      form.connection_id = exactHit.groupId || form.connection_id
      form.model = exactHit.label
    } else {
      const preferredOrder = ['gpt-image-2.6-sunburst', 'gpt-image-2.6', 'gpt-image-2.5', 'gpt-image-2', 'seedream-5.5', 'nano-banana-pro']
      const picked = (savedImageModel ? imgOpts.find((o) => o.label === savedImageModel) : undefined)
        || preferredOrder.map((m) => imgOpts.find((o) => o.label === m)).find(Boolean)
        || imgOpts[0]
      form.connection_id = picked.groupId || ''
      form.model = picked.label
      normalizeModel()
    }
  } else {
    form.model = savedImageModel || defaultImageModel || ''
  }

  const vidOpts = videoModelSelectOptions.value
  if (vidOpts.length) {
    const exactVid = videoForm.model && vidOpts.find((o) => (
      (videoForm.connection_id && String(o.value) === encodeScopedModel(videoForm.connection_id, videoForm.model))
      || (!videoForm.connection_id && o.label === videoForm.model)
    ))
    if (exactVid) {
      videoForm.connection_id = exactVid.groupId || videoForm.connection_id
      videoForm.model = exactVid.label
    } else {
      const preferredVidOrder = ['seedance2.5', 'seedance2.5-flash', 'seedance2.0', 'wan-3.0']
      const pickedVid = preferredVidOrder.map((m) => vidOpts.find((o) => o.label === m)).find(Boolean) || vidOpts[0]
      videoForm.connection_id = pickedVid.groupId || ''
      videoForm.model = pickedVid.label
      normalizeVideoModel()
    }
  } else {
    videoForm.model = ''
  }

  const chatOpts = agentModelSelectOptions.value
  if (chatOpts.length) {
    const exactChat = agentModel.value && chatOpts.find((o) => (
      (agentConnectionId.value && String(o.value) === encodeScopedModel(agentConnectionId.value, agentModel.value))
      || (!agentConnectionId.value && o.label === agentModel.value)
    ))
    if (exactChat) {
      agentConnectionId.value = exactChat.groupId || agentConnectionId.value
      agentModel.value = exactChat.label
    } else {
      const toolCapable = chatOpts.filter((o) => o.label.toLowerCase() !== 'gpt-6' && !String(getCatalogModel(o.label)?.description || '').includes('不支持工具'))
      const preferredChatOrder = ['gpt-6.2-sol', 'gpt-6-astra', 'gpt-6.2-astra', 'gpt-5.6-sol']
      const pickedChat = preferredChatOrder.map((m) => toolCapable.find((o) => o.label === m)).find(Boolean) || toolCapable[0] || chatOpts[0]
      agentConnectionId.value = pickedChat.groupId || ''
      agentModel.value = pickedChat.label
    }
  } else {
    agentModel.value = ''
  }
}

async function loadSettings() {
  try {
    const data = await api('/api/settings')
    applySettings(data)
  } catch (error: any) {
    showToast('error', error.message)
  }
}

async function loadStorage() {
  try {
    const data = await api('/api/storage')
    Object.assign(storageStatus, data)
    storageDraftPath.value = storageStatus.output_dir
  } catch {}
}

async function loadCatalogForSite(rawBaseUrl?: string, updateDefault = false) {
  const siteUrl = normalizePricingSiteUrl(rawBaseUrl)
  try {
    const query = rawBaseUrl ? `?base_url=${encodeURIComponent(siteUrl)}` : ''
    const cat = await api(`/api/catalog${query}`)
    const list: CatalogModelEntry[] = Array.isArray(cat.models) ? cat.models : []
    if (updateDefault || !catalogModels.value.length) {
      catalogModels.value = list
      updateDynamicModelCatalog(list)
    }
    const modelMap = new Map<string, CatalogModelEntry>()
    for (const entry of list) {
      if (entry?.id) modelMap.set(entry.id.toLowerCase(), entry)
    }
    const resolvedSite = normalizePricingSiteUrl(cat.base_url || siteUrl)
    pricingCatalogsBySite[resolvedSite] = {
      base_url: resolvedSite,
      groups: cat.groups || {},
      group_ratios: cat.group_ratios || {},
      models: modelMap,
    }
  } catch {}
}

async function loadCatalog() {
  await loadCatalogForSite(undefined, true)
  ensureConnectionPricingCatalogs()
}

function ensureConnectionPricingCatalogs() {
  const seenSites = new Set<string>()
  for (const conn of connections.value) {
    if (!conn.key_configured) continue
    const site = normalizePricingSiteUrl(conn.base_url)
    if (site && !seenSites.has(site) && !(site in pricingCatalogsBySite)) {
      seenSites.add(site)
      void loadCatalogForSite(site, false)
    }
  }
}

async function loadProjects() {
  try {
    const snap = await api('/api/projects')
    if (Array.isArray(snap?.items) && snap.items.length) {
      projectFolders.value = snap.items
    }
    if (snap?.active_project_id) {
      activeProjectId.value = String(snap.active_project_id)
    }
  } catch {}
}

async function switchProjectFolder(projectId: string) {
  if (!projectId || projectId === activeProjectId.value) return
  try {
    const snap = await api('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'select', id: projectId }),
    })
    projectFolders.value = snap.items || projectFolders.value
    activeProjectId.value = snap.active_project_id || projectId
    if (!isImageJobRunning.value) job.value = null
    if (!isVideoJobRunning.value) videoJob.value = null
    await Promise.all([loadBoardAssets(), loadJobHistory(true)])
    if (activeView.value === 'gallery') void resetGallery(1)
    showToast('info', `已切换至项目文件夹「${activeProjectName.value}」`)
  } catch (error: any) {
    showToast('error', error.message)
  }
}

async function createProjectFolder(name: string) {
  try {
    const snap = await api('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create', name }),
    })
    projectFolders.value = snap.items || projectFolders.value
    activeProjectId.value = snap.active_project_id || activeProjectId.value
    if (!isImageJobRunning.value) job.value = null
    if (!isVideoJobRunning.value) videoJob.value = null
    await Promise.all([loadBoardAssets(), loadJobHistory(true)])
    showToast('success', `已创建并切入文件夹「${name}」`)
  } catch (error: any) {
    showToast('error', error.message)
  }
}

async function renameProjectFolder(payload: { id: string; name: string }) {
  try {
    const snap = await api('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'rename', id: payload.id, name: payload.name }),
    })
    projectFolders.value = snap.items || projectFolders.value
    showToast('success', '文件夹已重命名')
  } catch (error: any) {
    showToast('error', error.message)
  }
}

async function deleteProjectFolder(folder: ProjectFolderItem) {
  if (folder.id === 'default') return
  const count = (folder.image_count || 0) + (folder.video_count || 0)
  const confirmed = await requestConfirmation({
    title: `移除文件夹「${folder.name}」？`,
    message: count > 0
      ? `该文件夹内的 ${count} 件作品不会丢失，将自动移回「默认项目」。`
      : '该空文件夹将被移除。',
    confirmLabel: '确认移除',
    tone: 'neutral',
  })
  if (!confirmed) return
  try {
    const snap = await api('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', id: folder.id }),
    })
    projectFolders.value = snap.items || projectFolders.value
    activeProjectId.value = snap.active_project_id || 'default'
    await Promise.all([loadBoardAssets(), loadJobHistory(true)])
    if (activeView.value === 'gallery') void resetGallery(1)
    showToast('success', '已移除文件夹，作品已保留')
  } catch (error: any) {
    showToast('error', error.message)
  }
}

async function archiveAssets(items: Array<Record<string, any>>, archived = true) {
  const ids = items.map((item) => String(item?.id || '')).filter(Boolean)
  if (!ids.length) return
  try {
    await api('/api/gallery/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: archived ? 'archive' : 'unarchive', scope: 'ids', ids }),
    })
    const stamp = archived ? new Date().toISOString() : ''
    for (const list of [boardAssets.value, allMediaAssets.value, galleryItems.value]) {
      for (const hit of list) {
        if (ids.includes(String(hit.id))) (hit as any).archived_at = stamp
      }
    }
    await loadBoardAssets()
    if (activeView.value === 'gallery') await resetGallery(galleryPage.value)
    showToast('success', archived ? `已归档 ${ids.length} 张，可在作品归档中查看` : `已退回画作舞台 ${ids.length} 张`)
  } catch (error: any) {
    showToast('error', error?.message || '归档失败')
  }
}

async function archiveStageFeed() {
  await archiveAssets(stageFeedImages.value, true)
}

async function toggleStarAsset(asset: Record<string, any>) {
  const id = String(asset?.id || '').trim()
  if (!id) return
  const nextStar = !asset.starred
  asset.starred = nextStar
  for (const list of [boardAssets.value, allMediaAssets.value, galleryItems.value]) {
    const hit = list.find((x) => String(x.id) === id)
    if (hit) hit.starred = nextStar
  }
  try {
    await api('/api/gallery/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'star', scope: 'ids', ids: [id], starred: nextStar }),
    })
    showToast('info', nextStar ? '已加入星标常用（可跨文件夹一键选用）' : '已取消星标')
  } catch (error: any) {
    showToast('error', error.message)
    void loadBoardAssets()
  }
}

function openCanvasComposerFromImage() {
  canvasInitialAssets.value = inputImages.value.map((img) => ({ url: img.previewUrl, name: img.name }))
  canvasInitialRatio.value = activeImageRatio.value !== 'auto' ? activeImageRatio.value : '1:1'
  canvasComposerOpen.value = true
}

function openCanvasComposerFromVideo() {
  canvasInitialAssets.value = videoImageQueue.value
    .filter((item) => Boolean(item.previewUrl))
    .map((item) => ({ url: item.previewUrl, name: item.name }))
  canvasInitialRatio.value = videoForm.aspect_ratio || '16:9'
  canvasComposerOpen.value = true
}

function openCanvasForAsset(asset: Record<string, any>) {
  if (!asset?.url) return
  canvasInitialAssets.value = [{ url: String(asset.url), name: String(asset.name || '作品') }]
  canvasInitialRatio.value = String(asset.submitted_aspect_ratio || asset.aspect_ratio || (activeImageRatio.value !== 'auto' ? activeImageRatio.value : '1:1'))
  canvasComposerOpen.value = true
}

async function onCanvasApplyToImage(payload: { baseFile: File; maskFile: File | null; aspectRatio: string }) {
  clearInputImages()
  addInputFiles([payload.baseFile])
  if (payload.maskFile) {
    maskFile.value = payload.maskFile
    maskPreviewUrl.value = URL.createObjectURL(payload.maskFile)
    if (!isGptImageModel(form.model)) {
      const gptOpt = imageModelSelectOptions.value.find((o) => isGptImageModel(o.label))
      if (gptOpt) {
        form.connection_id = gptOpt.groupId || form.connection_id
        form.model = gptOpt.label
        normalizeModel()
      }
    }
  }
  if (IMAGE_RATIOS.includes(payload.aspectRatio as ImageRatio)) {
    applyQuickRatio(payload.aspectRatio as ImageRatio)
  }
  canvasComposerOpen.value = false
  mobileStudioPane.value = 'controls'
  if (activeView.value !== 'create') await switchView('create')
  showToast('success', payload.maskFile ? '已带入构图底图与局部重绘透明蒙版' : '已将画布构图带入生图参考')
}

async function onCanvasApplyToVideo(payload: { baseFile: File; aspectRatio: string }) {
  clearVideoImageQueue()
  videoImageQueue.value = [{
    id: `canvas-${Date.now()}`,
    sourceKind: 'local',
    name: payload.baseFile.name,
    file: payload.baseFile,
    previewUrl: URL.createObjectURL(payload.baseFile),
    revokeOnRemove: true,
  }]
  if (currentVideoSpec.value.ratios.includes(payload.aspectRatio)) {
    videoForm.aspect_ratio = payload.aspectRatio
  }
  canvasComposerOpen.value = false
  mobileStudioPane.value = 'controls'
  if (activeView.value !== 'video') await switchView('video')
  showToast('success', '已将画布构图设为视频首帧 (@图1)')
}

async function onCanvasSaveGallery(payload: { dataUrl: string; name: string }) {
  try {
    await api('/api/gallery/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data_url: payload.dataUrl, name: payload.name, project_id: activeProjectId.value }),
    })
    await Promise.all([loadBoardAssets(), loadProjects(), loadStorage()])
    showToast('success', `已存入文件夹「${activeProjectName.value}」`)
  } catch (error: any) {
    showToast('error', error.message)
  }
}

async function loadBoardAssets() {
  try {
    const [folderPage, globalPage] = await Promise.all([
      api(`/api/gallery?offset=0&limit=48&sort=created_desc&media_type=all&project_id=${encodeURIComponent(activeProjectId.value)}`),
      api('/api/gallery?offset=0&limit=60&sort=created_desc&media_type=all&project_id=all'),
    ])
    boardAssets.value = folderPage.items || []
    allMediaAssets.value = globalPage.items || []
    void loadProjects()
  } catch {}
}

// Settings
function openSettings(tab: SettingsTab = 'connections') {
  settingsSection.value = tab
  if (settingsStatus.active_connection_id) selectConnectionEditor(settingsStatus.active_connection_id)
  else startNewConnection()
  connectionOpen.value = true
}

function closeConnection() {
  connectionOpen.value = false
}

function fillConnectionForm(connection: ConnectionProfile | null) {
  connectionForm.name = connection?.name || ''
  connectionForm.base_url = connection?.base_url || 'https://api.aikun.chat'
  connectionForm.api_key = ''
  connectionForm.default_model = connection?.default_model || 'gpt-image-2'
  connectionForm.m2a_protocol = Boolean(connection?.m2a_protocol)
  testedModels.value = []
  testedVideoModels.value = []
  testedChatModels.value = []
  testedAllModels.value = []
  testedDetectedGroups.value = []
}

function selectConnectionEditor(connectionId: string) {
  const conn = connections.value.find((c) => c.id === connectionId) || null
  editingConnectionId.value = conn?.id || ''
  fillConnectionForm(conn)
}

function startNewConnection() {
  editingConnectionId.value = ''
  fillConnectionForm(null)
}

function applySettings(data: any) {
  Object.assign(settingsStatus, data)
  if (!form.connection_id && data.active_connection_id) {
    form.connection_id = data.active_connection_id
  }
  syncSelectedModels()
  ensureConnectionPricingCatalogs()
}

async function testConnection() {
  try {
    testingConnection.value = true
    const result = await api('/api/settings/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...connectionForm, connection_id: editingConnectionId.value }),
    })
    if (result.settings) applySettings(result.settings)
    testedModels.value = Array.from(new Set((result.models || []).map(String).filter(Boolean)))
    testedVideoModels.value = Array.from(new Set((result.video_models || []).map(String).filter(Boolean)))
    testedChatModels.value = Array.from(new Set((result.chat_models || []).map(String).filter(Boolean)))
    testedAllModels.value = Array.from(new Set((result.all_models || result.models || []).map(String).filter(Boolean)))
    testedDetectedGroups.value = Array.from(new Set((result.detected_groups || []).map(String).filter(Boolean)))
    if (testedAllModels.value.length && !testedAllModels.value.includes(connectionForm.default_model)) {
      connectionForm.default_model = testedModels.value[0] || testedVideoModels.value[0] || testedChatModels.value[0] || testedAllModels.value[0]
    }
    showToast('success', `同步成功：生图 ${testedModels.value.length} / 视频 ${testedVideoModels.value.length} / 对话 ${testedChatModels.value.length}`)
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    testingConnection.value = false
  }
}

async function saveConnection() {
  try {
    savingConnection.value = true
    const wasUnconfigured = !hasAnyReadyKey.value
    const isNew = !editingConnectionId.value

    if (connectionForm.api_key.trim() || (!testedAllModels.value.length && editingConnection.value?.key_configured && !(editingConnection.value?.all_models?.length))) {
      const result = await api('/api/settings/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...connectionForm, connection_id: editingConnectionId.value }),
      })
      if (result.settings) applySettings(result.settings)
    testedModels.value = Array.from(new Set((result.models || []).map(String).filter(Boolean)))
      testedVideoModels.value = Array.from(new Set((result.video_models || []).map(String).filter(Boolean)))
      testedChatModels.value = Array.from(new Set((result.chat_models || []).map(String).filter(Boolean)))
      testedAllModels.value = Array.from(new Set((result.all_models || result.models || []).map(String).filter(Boolean)))
      testedDetectedGroups.value = Array.from(new Set((result.detected_groups || []).map(String).filter(Boolean)))
    }

    const personalCount = connections.value.filter((c) => !c.readonly && c.id !== editingConnectionId.value).length
    const finalName = connectionForm.name.trim()
      || (personalCount ? `密钥 ${personalCount + 1}` : '默认密钥')
    const finalDefaultModel = testedModels.value[0]
      || testedVideoModels.value[0]
      || testedChatModels.value[0]
      || testedAllModels.value[0]
      || connectionForm.default_model
      || 'gpt-image-2'

    const path = isNew ? '/api/connections' : `/api/connections/${editingConnectionId.value}`
    const data = await api(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...connectionForm,
        name: finalName,
        default_model: finalDefaultModel,
        activate: isNew,
        ...(testedAllModels.value.length ? {
          models: testedModels.value,
          video_models: testedVideoModels.value,
          chat_models: testedChatModels.value,
          all_models: testedAllModels.value,
          detected_groups: testedDetectedGroups.value,
        } : {}),
      }),
    })
    applySettings(data)
    const saved = isNew ? data.active_connection : data.connections?.find((c: ConnectionProfile) => c.id === editingConnectionId.value)
    selectConnectionEditor(saved?.id || data.active_connection_id)
    showToast('success', '密钥已保存并同步模型')
    if (wasUnconfigured) closeConnection()
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    savingConnection.value = false
  }
}

async function deleteConnection() {
  const connection = editingConnection.value
  if (!connection || connection.readonly) return
  if (!await requestConfirmation({ title: `删除“${connection.name}”？`, message: '该分组连接与保存的密钥将被移除。', confirmLabel: '删除', tone: 'danger' })) return
  try {
    savingConnection.value = true
    const data = await api(`/api/connections/${connection.id}/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    applySettings(data)
    if (data.active_connection_id) selectConnectionEditor(data.active_connection_id)
    else startNewConnection()
    showToast('success', '连接已删除')
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    savingConnection.value = false
  }
}

// Storage
async function storageAction(payload: Record<string, unknown>) {
  return api('/api/storage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
}
async function chooseStorageFolder() {
  try {
    storageBusy.value = true
    const data = await storageAction({ action: 'pick' })
    Object.assign(storageStatus, data)
    if (data.selected_path) storageDraftPath.value = data.selected_path
  } finally {
    storageBusy.value = false
  }
}
async function saveStorageFolder() {
  try {
    storageBusy.value = true
    const data = await storageAction({ action: 'set', output_dir: storageDraftPath.value.trim() })
    Object.assign(storageStatus, data)
    storageDraftPath.value = storageStatus.output_dir
    await Promise.all([resetGallery(), loadBoardAssets()])
    showToast('success', '目录已更新')
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    storageBusy.value = false
  }
}
async function resetStorageFolder() {
  try {
    storageBusy.value = true
    const data = await storageAction({ action: 'reset' })
    Object.assign(storageStatus, data)
    storageDraftPath.value = storageStatus.output_dir
    await Promise.all([resetGallery(), loadBoardAssets()])
    showToast('success', '已恢复默认目录')
  } finally {
    storageBusy.value = false
  }
}
async function openStorageFolder() {
  try { await storageAction({ action: 'open' }) } catch {}
}
async function persistBrowserStorage() {
  try {
    storageBusy.value = true
    Object.assign(storageStatus, await storageAction({ action: 'persist' }))
  } finally {
    storageBusy.value = false
  }
}
async function clearBrowserWorkspace() {
  if (!await requestConfirmation({ title: '清空浏览器作品？', message: '已保存的密钥不受影响。', confirmLabel: '清空', tone: 'danger' })) return
  try {
    storageBusy.value = true
    Object.assign(storageStatus, await storageAction({ action: 'clear' }))
    await Promise.all([resetGallery(), loadBoardAssets()])
  } finally {
    storageBusy.value = false
  }
}

// Files
function normalizedInputFile(file: File) {
  const declared = String(file.type || '').toLowerCase()
  if (INPUT_IMAGE_TYPES.has(declared)) return file
  const ext = file.name.split('.').pop()?.toLowerCase()
  const inferred = ext === 'png' ? 'image/png' : ['jpg', 'jpeg'].includes(ext || '') ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : ''
  return inferred ? new File([file], file.name, { type: inferred, lastModified: file.lastModified }) : null
}

function pulseHighlightAsset(key: string) {
  if (!key) return
  highlightedAssetKey.value = key
  if (highlightAssetTimer) clearTimeout(highlightAssetTimer)
  highlightAssetTimer = setTimeout(() => {
    if (highlightedAssetKey.value === key) highlightedAssetKey.value = ''
  }, 1600)
}

function moveArrayItem<T>(list: T[], fromIdx: number, toIdx: number): T[] {
  if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= list.length || toIdx >= list.length) {
    return list
  }
  const copy = [...list]
  const [picked] = copy.splice(fromIdx, 1)
  copy.splice(toIdx, 0, picked)
  return copy
}

function moveInputImageOrder(idx: number, delta: number) {
  inputImages.value = moveArrayItem(inputImages.value, idx, idx + delta)
}

function moveVideoImageOrder(idx: number, delta: number) {
  videoImageQueue.value = moveArrayItem(videoImageQueue.value, idx, idx + delta)
}

function moveVideoClipOrder(idx: number, delta: number) {
  videoClipQueue.value = moveArrayItem(videoClipQueue.value, idx, idx + delta)
}

function onRefTileDragStart(kind: 'image' | 'vimg' | 'vclip', idx: number, ev: DragEvent) {
  dragSortState.kind = kind
  dragSortState.fromIdx = idx
  if (ev.dataTransfer) {
    ev.dataTransfer.effectAllowed = 'move'
    try { ev.dataTransfer.setData('text/plain', `${kind}:${idx}`) } catch {}
  }
}

function onRefTileDragOver(kind: 'image' | 'vimg' | 'vclip', idx: number) {
  if (dragSortState.kind !== kind || dragSortState.fromIdx === idx) return
  const prefix = kind === 'image' ? 'img' : kind
  dragSortOverKey.value = `${prefix}:${idx}`
}

function onRefTileDragLeave(kind: 'image' | 'vimg' | 'vclip', idx: number) {
  const prefix = kind === 'image' ? 'img' : kind
  if (dragSortOverKey.value === `${prefix}:${idx}`) dragSortOverKey.value = ''
}

function onRefTileDrop(kind: 'image' | 'vimg' | 'vclip', targetIdx: number) {
  dragSortOverKey.value = ''
  if (dragSortState.kind !== kind || dragSortState.fromIdx < 0 || dragSortState.fromIdx === targetIdx) {
    dragSortState.kind = ''
    dragSortState.fromIdx = -1
    return
  }
  if (kind === 'image') {
    inputImages.value = moveArrayItem(inputImages.value, dragSortState.fromIdx, targetIdx)
  } else if (kind === 'vimg') {
    videoImageQueue.value = moveArrayItem(videoImageQueue.value, dragSortState.fromIdx, targetIdx)
  } else if (kind === 'vclip') {
    videoClipQueue.value = moveArrayItem(videoClipQueue.value, dragSortState.fromIdx, targetIdx)
  }
  dragSortState.kind = ''
  dragSortState.fromIdx = -1
}

function onRefTileDragEnd() {
  dragSortState.kind = ''
  dragSortState.fromIdx = -1
  dragSortOverKey.value = ''
}

function insertImageMentionTag(oneBasedIdx: number) {
  const tag = `@图${oneBasedIdx}`
  if (imageMentionEl.value) {
    imageMentionEl.value.insertExternalTagAtCursor(tag)
  } else if (!form.prompt.includes(tag)) {
    form.prompt = `${form.prompt}${form.prompt && !form.prompt.endsWith(' ') ? ' ' : ''}${tag}`
  }
}

function onImageMentionRequestUpload(insertAtOffset: number) {
  pendingImageMentionOffset.value = insertAtOffset
  imageFileInput.value?.click()
}

function onImageMentionRequestGallery(insertAtOffset: number) {
  pendingImageMentionOffset.value = insertAtOffset
  imageAssetPickerOpen.value = true
}

function onVideoMentionRequestUploadImage(insertAtOffset: number) {
  pendingVideoMention.value = { modality: 'image', offset: insertAtOffset }
  videoFileInput.value?.click()
}

function onVideoMentionRequestPickImage(insertAtOffset: number) {
  pendingVideoMention.value = { modality: 'image', offset: insertAtOffset }
  videoAssetPickerOpen.value = true
}

function onVideoMentionRequestUploadVideo(insertAtOffset: number) {
  pendingVideoMention.value = { modality: 'video', offset: insertAtOffset }
  videoRefVideoInput.value?.click()
}

function onVideoMentionRequestPickVideo(insertAtOffset: number) {
  pendingVideoMention.value = { modality: 'video', offset: insertAtOffset }
  videoVideoAssetPickerOpen.value = true
}

function onVideoMentionRequestUploadAudio(insertAtOffset: number) {
  pendingVideoMention.value = { modality: 'audio', offset: insertAtOffset }
  videoRefAudioInput.value?.click()
}

function flushPendingVideoMention(modality: 'image' | 'video' | 'audio', startOneBasedIdx: number, addedCount: number) {
  if (!pendingVideoMention.value || pendingVideoMention.value.modality !== modality || addedCount <= 0) return
  const offset = pendingVideoMention.value.offset
  pendingVideoMention.value = null
  const tags: string[] = []
  for (let k = 0; k < addedCount; k += 1) {
    const idx = startOneBasedIdx + k
    if (modality === 'image') tags.push(formatVideoImgTag(idx))
    else if (modality === 'video') tags.push(`@视频${idx}`)
    else tags.push(formatVideoAudioTag(idx))
  }
  const joined = tags.join(' ')
  if (videoMentionEl.value) {
    videoMentionEl.value.insertExternalTagAtCursor(joined, offset)
  } else {
    videoForm.prompt = `${videoForm.prompt}${videoForm.prompt && !videoForm.prompt.endsWith(' ') ? ' ' : ''}${joined}`
  }
}

function probeVideoClipDuration(srcUrl: string, targetId: string) {
  if (!srcUrl || typeof document === 'undefined') return
  const probe = document.createElement('video')
  probe.preload = 'metadata'
  probe.muted = true
  let settled = false
  const finish = (sec: number | null) => {
    if (settled) return
    settled = true
    probe.removeAttribute('src')
    try { probe.load() } catch {}
    if (sec && Number.isFinite(sec) && sec > 0) {
      const hit = videoClipQueue.value.find((item) => item.id === targetId)
      if (hit) hit.durationSeconds = sec
    }
  }
  const timer = window.setTimeout(() => finish(null), 5000)
  probe.onloadedmetadata = () => {
    window.clearTimeout(timer)
    finish(Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : null)
  }
  probe.onerror = () => {
    window.clearTimeout(timer)
    finish(null)
  }
  probe.src = srcUrl
}

function addInputFiles(files: Iterable<File>) {
  const startIdx = inputImages.value.length + 1
  let remaining = MAX_INPUT_IMAGES - inputImages.value.length
  const additions: ReferenceImage[] = []
  for (const candidate of files) {
    const file = normalizedInputFile(candidate)
    if (!file || !file.size || file.size > MAX_INPUT_BYTES || remaining <= 0) continue
    additions.push({ id: `ref-${Date.now()}-${++inputImageSequence}`, file, previewUrl: URL.createObjectURL(file), name: file.name })
    remaining -= 1
  }
  if (additions.length) {
    inputImages.value = [...inputImages.value, ...additions]
    if (pendingImageMentionOffset.value !== null) {
      const offset = pendingImageMentionOffset.value
      pendingImageMentionOffset.value = null
      imageAssetPickerOpen.value = false
      const tags = additions.map((_, k) => `@图${startIdx + k}`).join(' ')
      if (imageMentionEl.value) {
        imageMentionEl.value.insertExternalTagAtCursor(tags, offset)
      } else {
        form.prompt = `${form.prompt}${form.prompt && !form.prompt.endsWith(' ') ? ' ' : ''}${tags}`
      }
    }
  }
}

function onImageFilePick(event: Event) {
  const el = event.target as HTMLInputElement
  addInputFiles(Array.from(el.files || []))
  el.value = ''
}

function onImageDrop(event: DragEvent) {
  if (dragSortState.kind === 'image') return
  const dropped = Array.from(event.dataTransfer?.files || [])
  if (dropped.length) addInputFiles(dropped)
}

function clearMaskImage() {
  if (maskPreviewUrl.value) URL.revokeObjectURL(maskPreviewUrl.value)
  maskPreviewUrl.value = ''
  maskFile.value = null
}

function onMaskFilePick(event: Event) {
  const el = event.target as HTMLInputElement
  const first = Array.from(el.files || []).map(normalizedInputFile).find(Boolean)
  el.value = ''
  if (!first) return
  clearMaskImage()
  maskFile.value = first
  maskPreviewUrl.value = URL.createObjectURL(first)
}

function clearVideoLastFrame() {
  if (videoLastFramePreview.value) URL.revokeObjectURL(videoLastFramePreview.value)
  videoLastFramePreview.value = ''
  videoLastFrameFile.value = null
}

function onVideoLastFramePick(event: Event) {
  const el = event.target as HTMLInputElement
  const first = Array.from(el.files || []).map(normalizedInputFile).find(Boolean)
  el.value = ''
  if (!first) return
  clearVideoLastFrame()
  videoLastFrameFile.value = first
  videoLastFramePreview.value = URL.createObjectURL(first)
  if (String(videoForm.model || '').toLowerCase() === 'grok-imagine-video-1.5' && videoForm.resolution === '1080p') {
    videoForm.resolution = '720p'
  }
}

function clearInputImages() {
  inputImages.value.forEach((img) => URL.revokeObjectURL(img.previewUrl))
  inputImages.value = []
  clearMaskImage()
}

function removeInputImage(id: string) {
  const found = inputImages.value.find((i) => i.id === id)
  if (found) URL.revokeObjectURL(found.previewUrl)
  inputImages.value = inputImages.value.filter((i) => i.id !== id)
}

function clearVideoImageQueue() {
  for (const item of videoImageQueue.value) {
    if (item.revokeOnRemove && item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  }
  videoImageQueue.value = []
}

function clearVideoRefVideos() {
  for (const item of videoClipQueue.value) {
    if (item.revokeOnRemove && item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  }
  videoClipQueue.value = []
  videoVideoUrlDraft.value = ''
}

function clearVideoRefAudios() {
  for (const item of videoAudioQueue.value) {
    if (item.revokeOnRemove && item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  }
  videoAudioQueue.value = []
  videoAudioUrlDraft.value = ''
}

function removeVideoImageItem(id: string) {
  const found = videoImageQueue.value.find((i) => i.id === id)
  if (found?.revokeOnRemove && found.previewUrl) URL.revokeObjectURL(found.previewUrl)
  videoImageQueue.value = videoImageQueue.value.filter((i) => i.id !== id)
  enforceVideoResolutionCaps()
}

function removeVideoImageByAssetId(assetId: string) {
  videoImageQueue.value = videoImageQueue.value.filter((i) => !(i.sourceKind === 'asset' && String(i.assetId) === String(assetId)))
}

function addVideoRefImageUrl() {
  const u = videoImageUrlDraft.value.trim()
  if (!/^https?:\/\/\S+/i.test(u)) {
    showToast('warning', '请输入以 http:// 或 https:// 开头的图片链接')
    return
  }
  if (totalVideoRefImages.value >= maxVideoRefImages.value || totalVideoAllRefs.value >= maxTotalVideoRefs.value) {
    showToast('warning', `当前模型最多支持 ${maxVideoRefImages.value} 张参考图`)
    return
  }
  const startIdx = videoImageQueue.value.length + 1
  const shortName = u.split('/').pop()?.split('?')[0]?.slice(0, 32) || `链接图 ${startIdx}`
  videoImageQueue.value = [
    ...videoImageQueue.value,
    {
      id: `vurl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sourceKind: 'url',
      name: shortName,
      previewUrl: u,
      remoteUrl: u,
    },
  ]
  videoImageUrlDraft.value = ''
  videoImageUrlOpen.value = false
  enforceVideoResolutionCaps()
  flushPendingVideoMention('image', startIdx, 1)
}

function pickGalleryImageForVideo(img: Record<string, any>) {
  if (!img?.id) return
  const aid = String(img.id)
  if (videoImageQueue.value.some((x) => x.sourceKind === 'asset' && String(x.assetId) === aid)) {
    videoAssetPickerOpen.value = false
    return
  }
  if (totalVideoRefImages.value >= maxVideoRefImages.value || totalVideoAllRefs.value >= maxTotalVideoRefs.value) {
    showToast('warning', `当前模型最多支持 ${maxVideoRefImages.value} 张参考图`)
    return
  }
  const startIdx = videoImageQueue.value.length + 1
  videoImageQueue.value = [
    ...videoImageQueue.value,
    {
      id: `vgal-${aid}-${Date.now()}`,
      sourceKind: 'asset',
      name: String(img.name || `作品图 ${startIdx}`),
      previewUrl: String(img.url || img.remote_url || ''),
      assetId: aid,
      remoteUrl: String(img.remote_url || ''),
    },
  ]
  videoAssetPickerOpen.value = false
  enforceVideoResolutionCaps()
  flushPendingVideoMention('image', startIdx, 1)
}

function enforceVideoResolutionCaps() {
  const low = String(videoForm.model || '').toLowerCase()
  if (low === 'grok-imagine-video-1.5' && videoForm.resolution === '1080p' && (
    videoLastFrameFile.value
    || totalVideoRefImages.value > 1
    || (totalVideoRefImages.value === 1 && videoForm.grok_ref_mode === 'reference')
  )) {
    videoForm.resolution = '720p'
  }
  if (low.startsWith('seedance') && (isSeedanceEditOrExtend.value || totalVideoRefVideos.value > 0) && (videoForm.resolution === '1080p' || videoForm.resolution === '4k')) {
    videoForm.resolution = '720p'
  }
}

function appendLocalVideoImageFiles(pickedFiles: File[]) {
  if (!pickedFiles.length) return
  const startIdx = videoImageQueue.value.length + 1
  const room = Math.max(0, Math.min(maxVideoRefImages.value - totalVideoRefImages.value, maxTotalVideoRefs.value - totalVideoAllRefs.value))
  const additions: OrderedVideoImageRef[] = []
  for (const f of pickedFiles.slice(0, room)) {
    if (f.size > 30 * 1024 * 1024) {
      showToast('warning', `图片 ${f.name} 超过 30MB 上限，已跳过`)
      continue
    }
    additions.push({
      id: `vloc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      sourceKind: 'local',
      name: f.name,
      file: f,
      previewUrl: URL.createObjectURL(f),
      revokeOnRemove: true,
    })
  }
  if (additions.length) {
    videoImageQueue.value = [...videoImageQueue.value, ...additions]
    enforceVideoResolutionCaps()
    flushPendingVideoMention('image', startIdx, additions.length)
  }
}

function onVideoFilePick(event: Event) {
  const el = event.target as HTMLInputElement
  const picked = Array.from(el.files || []).map(normalizedInputFile).filter((f): f is File => Boolean(f))
  el.value = ''
  appendLocalVideoImageFiles(picked)
}

function onVideoImageDrop(event: DragEvent) {
  if (dragSortState.kind === 'vimg') return
  const dropped = Array.from(event.dataTransfer?.files || []).map(normalizedInputFile).filter((f): f is File => Boolean(f))
  if (dropped.length) appendLocalVideoImageFiles(dropped)
}

function onVideoRefVideoPick(event: Event) {
  const el = event.target as HTMLInputElement
  const files = Array.from(el.files || [])
  el.value = ''
  if (!files.length) return
  const singleOnly = isSeedanceEditOrExtend.value
  if (singleOnly) clearVideoRefVideos()
  const startIdx = videoClipQueue.value.length + 1
  const cap = singleOnly ? 1 : maxVideoRefVideos.value
  const room = Math.max(0, Math.min(cap - totalVideoRefVideos.value, maxTotalVideoRefs.value - totalVideoAllRefs.value))
  const additions: OrderedVideoClipRef[] = []
  for (const f of files.slice(0, room)) {
    if (f.size > MAX_VIDEO_REF_BYTES) {
      showToast('warning', `视频 ${f.name} 超过 256MB 上限，已跳过`)
      continue
    }
    const id = `vid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const previewUrl = URL.createObjectURL(f)
    additions.push({
      id,
      sourceKind: 'local',
      name: f.name,
      file: f,
      previewUrl,
      durationSeconds: null,
      revokeOnRemove: true,
    })
  }
  if (additions.length) {
    videoClipQueue.value = [...videoClipQueue.value, ...additions]
    for (const added of additions) {
      probeVideoClipDuration(added.previewUrl, added.id)
    }
    clearVideoLastFrame()
    enforceVideoResolutionCaps()
    flushPendingVideoMention('video', startIdx, additions.length)
  }
}

function removeVideoClipItem(id: string) {
  const found = videoClipQueue.value.find((i) => i.id === id)
  if (found?.revokeOnRemove && found.previewUrl) URL.revokeObjectURL(found.previewUrl)
  videoClipQueue.value = videoClipQueue.value.filter((i) => i.id !== id)
  enforceVideoResolutionCaps()
}

function removeVideoClipByAssetId(assetId: string) {
  videoClipQueue.value = videoClipQueue.value.filter((i) => !(i.sourceKind === 'asset' && String(i.assetId) === String(assetId)))
}

function pickGalleryVideoForRef(vid: Record<string, any>, replaceSingle = false) {
  if (!vid?.id) return
  const aid = String(vid.id)
  if (replaceSingle || isSeedanceEditOrExtend.value) {
    clearVideoRefVideos()
  } else {
    if (videoClipQueue.value.some((x) => x.sourceKind === 'asset' && String(x.assetId) === aid)) {
      videoVideoAssetPickerOpen.value = false
      return
    }
    if (totalVideoRefVideos.value >= maxVideoRefVideos.value || totalVideoAllRefs.value >= maxTotalVideoRefs.value) {
      showToast('warning', `当前模型最多支持 ${maxVideoRefVideos.value} 段参考视频`)
      return
    }
  }
  const startIdx = videoClipQueue.value.length + 1
  const clipId = `vgalclip-${aid}-${Date.now()}`
  const preview = String(vid.url || vid.remote_url || '')
  const knownSec = Number(vid.seconds || vid.duration_seconds || 0)
  videoClipQueue.value = [
    ...videoClipQueue.value,
    {
      id: clipId,
      sourceKind: 'asset',
      name: String(vid.name || `作品视频 ${startIdx}`),
      previewUrl: preview,
      assetId: aid,
      remoteUrl: String(vid.remote_url || ''),
      durationSeconds: knownSec > 0 ? knownSec : null,
    },
  ]
  if (!(knownSec > 0) && preview) {
    probeVideoClipDuration(preview, clipId)
  }
  clearVideoLastFrame()
  videoVideoAssetPickerOpen.value = false
  enforceVideoResolutionCaps()
  flushPendingVideoMention('video', startIdx, 1)
}

function addVideoRefVideoUrl(replaceSingle = false) {
  const u = videoVideoUrlDraft.value.trim()
  if (!/^https?:\/\/\S+/i.test(u)) {
    showToast('warning', '请输入以 http:// 或 https:// 开头的公网视频链接')
    return
  }
  if (replaceSingle || isSeedanceEditOrExtend.value) {
    clearVideoRefVideos()
  } else if (totalVideoRefVideos.value >= maxVideoRefVideos.value || totalVideoAllRefs.value >= maxTotalVideoRefs.value) {
    showToast('warning', `当前模型最多支持 ${maxVideoRefVideos.value} 段参考视频`)
    return
  }
  const startIdx = videoClipQueue.value.length + 1
  const clipId = `vurlclip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const shortName = u.split('/').pop()?.split('?')[0]?.slice(0, 32) || `链接视频 ${startIdx}`
  videoClipQueue.value = [
    ...videoClipQueue.value,
    {
      id: clipId,
      sourceKind: 'url',
      name: shortName,
      previewUrl: '',
      remoteUrl: u,
      durationSeconds: null,
    },
  ]
  probeVideoClipDuration(u, clipId)
  clearVideoLastFrame()
  videoVideoUrlDraft.value = ''
  videoVideoUrlOpen.value = false
  enforceVideoResolutionCaps()
  flushPendingVideoMention('video', startIdx, 1)
}

function onVideoRefAudioPick(event: Event) {
  const el = event.target as HTMLInputElement
  const files = Array.from(el.files || [])
  el.value = ''
  if (!files.length) return
  const startIdx = videoAudioQueue.value.length + 1
  const room = Math.max(0, Math.min(maxVideoRefAudios.value - totalVideoRefAudios.value, maxTotalVideoRefs.value - totalVideoAllRefs.value))
  const additions: OrderedVideoAudioRef[] = []
  for (const f of files.slice(0, room)) {
    if (f.size > MAX_AUDIO_REF_BYTES) {
      showToast('warning', `音频 ${f.name} 超过 30MB 上限，已跳过`)
      continue
    }
    additions.push({
      id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      sourceKind: 'local',
      name: f.name,
      file: f,
      previewUrl: URL.createObjectURL(f),
      revokeOnRemove: true,
    })
  }
  if (additions.length) {
    videoAudioQueue.value = [...videoAudioQueue.value, ...additions]
    clearVideoLastFrame()
    flushPendingVideoMention('audio', startIdx, additions.length)
  }
}

function removeVideoAudioItem(id: string) {
  const found = videoAudioQueue.value.find((i) => i.id === id)
  if (found?.revokeOnRemove && found.previewUrl) URL.revokeObjectURL(found.previewUrl)
  videoAudioQueue.value = videoAudioQueue.value.filter((i) => i.id !== id)
}

function addVideoRefAudioUrl() {
  const u = videoAudioUrlDraft.value.trim()
  if (!/^https?:\/\/\S+/i.test(u)) {
    showToast('warning', '请输入以 http:// 或 https:// 开头的公网音频链接')
    return
  }
  if (totalVideoRefAudios.value >= maxVideoRefAudios.value || totalVideoAllRefs.value >= maxTotalVideoRefs.value) {
    showToast('warning', `当前模型最多支持 ${maxVideoRefAudios.value} 段参考音频`)
    return
  }
  const startIdx = videoAudioQueue.value.length + 1
  const shortName = u.split('/').pop()?.split('?')[0]?.slice(0, 32) || `链接音频 ${startIdx}`
  clearVideoLastFrame()
  videoAudioQueue.value = [
    ...videoAudioQueue.value,
    {
      id: `audurl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sourceKind: 'url',
      name: shortName,
      previewUrl: '',
      remoteUrl: u,
    },
  ]
  videoAudioUrlDraft.value = ''
  videoAudioUrlOpen.value = false
  flushPendingVideoMention('audio', startIdx, 1)
}

function onSwitchVideoTaskMode(nextMode: string) {
  videoForm.task_mode = nextMode
  if (nextMode === 'edit' || nextMode === 'extend') {
    clearVideoLastFrame()
    if (videoClipQueue.value.length > 1) {
      const keep = videoClipQueue.value[0]
      for (const extra of videoClipQueue.value.slice(1)) {
        if (extra.revokeOnRemove && extra.previewUrl) URL.revokeObjectURL(extra.previewUrl)
      }
      videoClipQueue.value = [keep]
    }
  }
  enforceVideoResolutionCaps()
}

function insertVideoRefTag(customTag?: string) {
  const isH3 = videoForm.model.toLowerCase() === 'minimax-h3'
  const tag = customTag || (isH3 ? '<Picture 1>' : '@图1')
  if (videoMentionEl.value) {
    videoMentionEl.value.insertExternalTagAtCursor(tag)
  } else if (!videoForm.prompt.includes(tag)) {
    videoForm.prompt = `${videoForm.prompt}${videoForm.prompt && !videoForm.prompt.endsWith(' ') ? ' ' : ''}${tag} `
  }
}

function findMissingPromptReferenceTags(
  promptText: string,
  imgCount: number,
  vidCount = 0,
  audCount = 0,
): string[] {
  const text = String(promptText || '')
  if (!text) return []
  const missing: string[] = []
  const addUnique = (t: string) => { if (!missing.includes(t)) missing.push(t) }
  for (const m of text.matchAll(/@图(\d+)/g)) {
    const idx = Number(m[1])
    if (idx > imgCount) addUnique(m[0])
  }
  for (const m of text.matchAll(/<Picture\s+(\d+)>/gi)) {
    const idx = Number(m[1])
    if (idx > imgCount) addUnique(m[0])
  }
  for (const m of text.matchAll(/@视频(\d+)/g)) {
    const idx = Number(m[1])
    if (idx > vidCount) addUnique(m[0])
  }
  for (const m of text.matchAll(/@音频(\d+)/g)) {
    const idx = Number(m[1])
    if (idx > audCount) addUnique(m[0])
  }
  for (const m of text.matchAll(/<Audio\s+(\d+)>/gi)) {
    const idx = Number(m[1])
    if (idx > audCount) addUnique(m[0])
  }
  return missing
}

// Image Job
const netPrefsStorageKey = 'klong-studio-net-prefs-v1'
const initialNetPrefs = (() => {
  try { return JSON.parse(window.localStorage.getItem(netPrefsStorageKey) || '{}') || {} } catch { return {} }
})()
const requestTimeout = ref<number>((Number(initialNetPrefs.timeout) >= 60 && Number(initialNetPrefs.timeout) <= 1800) ? Number(initialNetPrefs.timeout) : 600)
const networkRetries = ref<number>([0, 1, 2].includes(Number(initialNetPrefs.retries)) ? Number(initialNetPrefs.retries) : 1)
const concurrencyMode = ref<string>(['auto', '1', '2', 'all'].includes(String(initialNetPrefs.concurrencyMode)) ? String(initialNetPrefs.concurrencyMode) : 'auto')

function saveNetPrefs() {
  try {
    window.localStorage.setItem(netPrefsStorageKey, JSON.stringify({
      timeout: requestTimeout.value,
      retries: networkRetries.value,
      concurrencyMode: concurrencyMode.value,
    }))
  } catch {}
}

function setRequestTimeout(v: number) {
  requestTimeout.value = (Number.isFinite(v) && v >= 60 && v <= 1800) ? Math.round(v) : 600
  saveNetPrefs()
}

function setNetworkRetries(v: number) {
  networkRetries.value = [0, 1, 2].includes(v) ? v : 1
  saveNetPrefs()
}

watch(concurrencyMode, () => saveNetPrefs())

function recommendedImageConcurrency(_modelId: string, count: number): number {
  if (isImageOnPreset.value) return 1
  return Math.max(1, Math.min(Number(count) || 1, 8))
}

function resolveConcurrencyChoice(modelId: string, count: number, mode: string): number {
  if (isImageOnPreset.value) return 1
  const c = Math.max(1, Number(count) || 1)
  if (mode === '1') return 1
  if (mode === '2') return Math.min(c, 2)
  if (mode === '4') return Math.min(c, 4)
  if (mode === 'all') return Math.min(c, 16)
  return recommendedImageConcurrency(modelId, c)
}

function normalizeModel() {
  const qualities = modelQualityOptions(form.model)
  if (qualities.length && !qualities.includes(form.quality)) {
    form.quality = qualities.includes('auto') ? 'auto' : (qualities.includes('medium') ? 'medium' : qualities[0])
  }
  if (!isGptImage26Model(form.model) && ['gif', 'svg'].includes(form.output_format)) {
    form.output_format = 'auto'
  }
  if (isImageOnPreset.value && Number(form.count) > 2) {
    form.count = 2
  }
  form.concurrency = recommendedImageConcurrency(form.model, Math.max(1, Number(form.count) || 1))
}

function startNewCreation() {
  job.value = null
  submitting.value = false
  elapsed.value = 0
  clearInputImages()
  form.prompt = ''
  mobileStudioPane.value = 'controls'
}

function onPickImageHistory(jobId: string) {
  if (!jobId) {
    job.value = null
    submitting.value = false
    elapsed.value = 0
    return
  }
  const found = imageHistoryItems.value.find((i) => i.id === jobId)
  if (found) void restoreHistoryJob(found)
}

function inferMediaMime(file: File): string {
  const raw = String(file.type || '').split(';')[0].trim().toLowerCase()
  if (raw.startsWith('image/') || raw.startsWith('video/') || raw.startsWith('audio/')) return raw
  const name = String(file.name || '').toLowerCase()
  if (name.endsWith('.mov')) return 'video/quicktime'
  if (name.endsWith('.webm')) return 'video/webm'
  if (name.endsWith('.mp4')) return 'video/mp4'
  if (name.endsWith('.wav')) return 'audio/wav'
  if (name.endsWith('.m4a')) return 'audio/mp4'
  if (name.endsWith('.aac')) return 'audio/aac'
  if (name.endsWith('.ogg')) return 'audio/ogg'
  if (name.endsWith('.flac')) return 'audio/flac'
  if (name.endsWith('.mp3')) return 'audio/mpeg'
  if (name.endsWith('.webp')) return 'image/webp'
  if (name.endsWith('.gif')) return 'image/gif'
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg'
  return 'image/png'
}

function fileData(file: File) {
  return new Promise<string>((resolve, reject) => {
    const mime = inferMediaMime(file)
    const blob = file.type && file.type.toLowerCase().startsWith(mime.split('/')[0] + '/') ? file : new Blob([file], { type: mime })
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('读取媒体文件失败'))
    reader.onerror = () => reject(new Error('读取媒体文件失败'))
    reader.readAsDataURL(blob)
  })
}

async function createJob() {
  try {
    if (!hasAnyReadyKey.value) {
      openSettings('connections')
      showToast('warning', '请先配置 API 密钥')
      return
    }
    if (!form.model) {
      openSettings('connections')
      showToast('warning', '当前密钥暂无可用图像模型，请添加生图密钥')
      return
    }
    const missingImgRefs = findMissingPromptReferenceTags(form.prompt, inputImages.value.length)
    if (missingImgRefs.length) {
      const proceed = await requestConfirmation({
        title: '提示词引用的参考图尚未补齐',
        message: `提示词中引用了 ${missingImgRefs.join('、')}，但当前仅选入 ${inputImages.value.length} 张参考图。是否仍要继续生成？`,
        confirmLabel: '仍要生成',
        cancelLabel: '返回补传',
      })
      if (!proceed) return
    }
    submitting.value = true
    const rawCount = Math.max(1, Number(form.count) || 1)
    const count = isImageOnPreset.value ? Math.min(2, rawCount) : rawCount
    const qualities = modelQualityOptions(form.model)
    if (isNanoBananaModel(form.model)) form.size = normalizeNanoBananaSize(form.size)
    else if (!isExactImageModel(form.model)) form.size = constrainImageSizeValue(form.size)
    // Strictly sequential encoding guarantees 1:1 visual-to-upload index ordering
    const inputImageData: string[] = []
    for (const img of inputImages.value) {
      inputImageData.push(await fileData(img.file))
    }
    if (inputImageData.length && form.output_format === 'svg') {
      form.output_format = 'auto'
    }
    const maskImageData = (maskFile.value && inputImageData.length && !['gif', 'svg'].includes(form.output_format))
      ? await fileData(maskFile.value)
      : ''
    const created: Job = await api('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...form,
        media_type: 'image',
        project_id: activeProjectId.value,
        aspect_ratio: (isGeminiModel.value || !form.size) ? form.aspect_ratio : '',
        image_size: (isGeminiModel.value || !form.size) ? form.image_size : '',
        submitted_aspect_ratio: activeImageRatio.value,
        submitted_image_size: activeImageResolution.value,
        quality: (qualities.length && form.quality !== 'auto') ? form.quality : '',
        count,
        concurrency: resolveConcurrencyChoice(form.model, count, concurrencyMode.value),
        timeout: requestTimeout.value,
        retries: networkRetries.value,
        input_images: inputImageData,
        ...(maskImageData ? { mask_image: maskImageData } : {}),
        ...(form.output_format === 'gif'
          ? {
              ...(Number(form.frame_count) > 0 ? { frame_count: Number(form.frame_count) } : {}),
              ...(Number(form.frame_duration_ms) > 0 ? { frame_duration_ms: Number(form.frame_duration_ms) } : {}),
              gif_only: Boolean(form.gif_only),
            }
          : {}),
      }),
    })
    agentJobsById[created.id] = created
    job.value = created
    startedAt.value = Date.parse(created.started_at || created.created_at || '') || Date.now()
    elapsed.value = 0
    mobileStudioPane.value = 'stage'
    upsertJobHistory(created)
    startPollingJob(created.id)
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    submitting.value = false
  }
}

// Video Job
function normalizeVideoModel() {
  const spec = videoModelSpec(videoForm.model)
  if (!spec.resolutions.includes(videoForm.resolution)) videoForm.resolution = spec.resolutions.includes('720p') ? '720p' : spec.resolutions[0]
  if (!spec.ratios.includes(videoForm.aspect_ratio)) videoForm.aspect_ratio = spec.ratios[0] || '16:9'
  if (!spec.modes.includes(videoForm.task_mode)) videoForm.task_mode = spec.modes[0] || 'generate'
  videoForm.seconds = Math.max(spec.min_seconds, Math.min(spec.max_seconds, Number(videoForm.seconds) || spec.default_seconds))
  if (!spec.supports_last_frame) clearVideoLastFrame()
  enforceVideoResolutionCaps()
}

function onPickVideoHistory(jobId: string) {
  if (!jobId) {
    videoJob.value = null
    videoSubmitting.value = false
    videoElapsed.value = 0
    return
  }
  void (async () => {
    try {
      const restored = await api(`/api/jobs/${jobId}`)
      videoJob.value = restored
      if (restored.prompt) videoForm.prompt = restored.prompt
      if (restored.connection_id) videoForm.connection_id = restored.connection_id
      if (restored.model) {
        videoForm.model = restored.model
        normalizeVideoModel()
      }
      if (restored.aspect_ratio) videoForm.aspect_ratio = restored.aspect_ratio
      if (restored.resolution) videoForm.resolution = restored.resolution
      if (restored.seconds) videoForm.seconds = Number(restored.seconds)
      videoElapsed.value = Math.round(Number(restored.result?.duration_seconds) || 0)
      if (['queued', 'running'].includes(restored.status)) {
        videoStartedAt.value = Date.parse(restored.started_at || restored.created_at || '') || Date.now()
        startPollingJob(restored.id)
      }
    } catch (error: any) {
      showToast('error', error.message)
    }
  })()
}

function reuseVideoAssetPrompt(vid: Record<string, any>) {
  if (vid.prompt) videoForm.prompt = String(vid.prompt)
  if (vid.model) {
    videoForm.model = String(vid.model)
    normalizeVideoModel()
  }
  mobileStudioPane.value = 'controls'
  showToast('info', '已填入该样片的提示词与参数')
}

function resetVideoCreation() {
  videoJob.value = null
  videoSubmitting.value = false
  videoElapsed.value = 0
  videoImageUrlDraft.value = ''
  clearVideoImageQueue()
  clearVideoRefVideos()
  clearVideoRefAudios()
  clearVideoLastFrame()
  videoForm.prompt = ''
  videoForm.reference_url = ''
  videoForm.task_mode = 'generate'
  videoForm.seed = ''
  mobileStudioPane.value = 'controls'
}

async function sendVideoAssetToWorkbench(vid: Record<string, any>, targetMode: 'generate' | 'edit' | 'extend' = 'extend') {
  if (!vid) return
  closeImageViewer()
  const curSpec = videoModelSpec(videoForm.model)
  const needsSeedance = targetMode === 'edit' || targetMode === 'extend'
  const currentOk = needsSeedance
    ? curSpec.modes.includes(targetMode)
    : Boolean(curSpec.supports_reference_videos)

  if (!currentOk) {
    const candidateOpt = videoModelSelectOptions.value.find((opt) => {
      const m = decodeScopedModel(String(opt.value)).model
      const sp = videoModelSpec(m)
      return needsSeedance ? sp.modes.includes(targetMode) : Boolean(sp.supports_reference_videos)
    })
    if (candidateOpt) {
      onPickScopedVideoModel(String(candidateOpt.value))
    } else {
      videoForm.model = 'seedance2.5'
      videoForm.connection_id = ''
      normalizeVideoModel()
      showToast('info', '当前密钥未包含 Seedance / Wan 3.0，已为您切至 seedance2.5（提交前请确认已添加「视频分组」密钥）')
    }
  }

  videoForm.task_mode = needsSeedance ? targetMode : 'generate'
  clearVideoLastFrame()
  clearVideoRefVideos()
  if (vid.id) {
    pickGalleryVideoForRef(vid, true)
  } else if (vid.remote_url || vid.url) {
    videoVideoUrlDraft.value = String(vid.remote_url || vid.url)
    addVideoRefVideoUrl(true)
  }
  if (targetMode === 'extend' && !videoForm.prompt.trim()) {
    videoForm.prompt = vid.prompt
      ? `沿用 @视频1 的主体与光影风格，从原片结尾自然顺延续拍：${String(vid.prompt).slice(0, 120)}`
      : '沿用 @视频1 的画面风格与镜头运动，从原片结尾自然顺延续拍'
  } else if (targetMode === 'edit' && !videoForm.prompt.trim()) {
    videoForm.prompt = '保持 @视频1 主体动作连贯，调整画面光影与细节氛围：'
  }
  enforceVideoResolutionCaps()
  mobileStudioPane.value = 'controls'
  if (activeView.value !== 'video') await switchView('video')
}

async function createVideoJob() {
  try {
    if (!hasAnyReadyKey.value) {
      openSettings('connections')
      showToast('warning', '请先配置 API 密钥')
      return
    }
    if (!videoForm.model) {
      openSettings('connections')
      showToast('warning', '当前密钥暂无可用视频模型，请添加视频密钥')
      return
    }
    normalizeVideoModel()
    const spec = currentVideoSpec.value
    const editOrExtend = isSeedanceEditOrExtend.value
    if (editOrExtend && totalVideoRefVideos.value !== 1) {
      showToast('warning', '视频编辑与续拍延长模式必须选入 1 段原视频')
      return
    }

    let totalLocalUploadBytes = 0
    if (!editOrExtend) {
      for (const vf of videoImageQueue.value) {
        if (vf.sourceKind === 'local' && vf.file) totalLocalUploadBytes += vf.file.size
      }
    }
    if (editOrExtend || spec.supports_reference_videos) {
      for (const lv of videoClipQueue.value) {
        if (lv.sourceKind === 'local' && lv.file) totalLocalUploadBytes += lv.file.size
      }
    }
    if (!editOrExtend && spec.supports_reference_audios) {
      for (const la of videoAudioQueue.value) {
        if (la.sourceKind === 'local' && la.file) totalLocalUploadBytes += la.file.size
      }
    }
    if (!editOrExtend && spec.supports_last_frame && !videoClipQueue.value.length && !videoAudioQueue.value.length && videoLastFrameFile.value) {
      totalLocalUploadBytes += videoLastFrameFile.value.size
    }
    if (totalLocalUploadBytes > MAX_TOTAL_UPLOAD_BYTES) {
      showToast('warning', `单次上传的本地素材总体积不能超过 480MB（当前约 ${(totalLocalUploadBytes / 1024 / 1024).toFixed(1)}MB）`)
      return
    }

    const missingVidRefs = findMissingPromptReferenceTags(
      videoForm.prompt,
      editOrExtend ? 0 : totalVideoRefImages.value,
      editOrExtend ? Math.min(1, totalVideoRefVideos.value) : totalVideoRefVideos.value,
      editOrExtend ? 0 : totalVideoRefAudios.value,
    )
    if (missingVidRefs.length) {
      const proceed = await requestConfirmation({
        title: '提示词引用的参考素材尚未补齐',
        message: `提示词中引用了 ${missingVidRefs.join('、')}，但当前已选素材数量不足。素材缺失或顺位不符会导致视频作废，是否仍要提交？`,
        confirmLabel: '仍要提交',
        cancelLabel: '返回核对',
      })
      if (!proceed) return
    }

    videoSubmitting.value = true
    const createdBlobRefs: string[] = []
    const encodeLocalMedia = async (file: File) => {
      if (runtimeMode.value === 'browser') {
        const refToken = registerEphemeralMediaBlob(file, file.name)
        createdBlobRefs.push(refToken)
        return refToken
      }
      return fileData(file)
    }

    try {
      const orderedReferenceImages: Array<{ kind: 'media' | 'asset'; value: string }> = []
      if (!editOrExtend) {
        for (const item of videoImageQueue.value) {
          if (item.sourceKind === 'asset' && item.assetId) {
            orderedReferenceImages.push({ kind: 'asset', value: String(item.assetId) })
          } else if (item.sourceKind === 'local' && item.file) {
            orderedReferenceImages.push({ kind: 'media', value: await encodeLocalMedia(item.file) })
          } else if (item.sourceKind === 'url' && item.remoteUrl?.trim()) {
            orderedReferenceImages.push({ kind: 'media', value: item.remoteUrl.trim() })
          }
        }
        if (!orderedReferenceImages.length && videoForm.reference_url.trim()) {
          orderedReferenceImages.push({ kind: 'media', value: videoForm.reference_url.trim() })
        }
      }

      const orderedReferenceVideos: Array<{ kind: 'media' | 'asset'; value: string }> = []
      if (editOrExtend || spec.supports_reference_videos) {
        const activeClips = editOrExtend ? videoClipQueue.value.slice(0, 1) : videoClipQueue.value
        for (const clip of activeClips) {
          if (clip.sourceKind === 'asset' && clip.assetId) {
            orderedReferenceVideos.push({ kind: 'asset', value: String(clip.assetId) })
          } else if (clip.sourceKind === 'local' && clip.file) {
            orderedReferenceVideos.push({ kind: 'media', value: await encodeLocalMedia(clip.file) })
          } else if (clip.sourceKind === 'url' && clip.remoteUrl?.trim()) {
            orderedReferenceVideos.push({ kind: 'media', value: clip.remoteUrl.trim() })
          }
        }
      }

      const refAudios: string[] = []
      if (!editOrExtend && spec.supports_reference_audios) {
        for (const aud of videoAudioQueue.value) {
          if (aud.sourceKind === 'local' && aud.file) {
            refAudios.push(await encodeLocalMedia(aud.file))
          } else if (aud.sourceKind === 'url' && aud.remoteUrl?.trim()) {
            refAudios.push(aud.remoteUrl.trim())
          }
        }
      }

      const lastFrameData = (!editOrExtend && spec.supports_last_frame && !orderedReferenceVideos.length && !refAudios.length && videoLastFrameFile.value)
        ? await encodeLocalMedia(videoLastFrameFile.value)
        : ''

      const seedClean = String(videoForm.seed ?? '').trim()
      const seedNum = (seedClean !== '' && Number.isInteger(Number(seedClean)) && Number(seedClean) >= 0 && Number(seedClean) <= 2147483647)
        ? Number(seedClean)
        : undefined

      const created: Job = await api('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          media_type: 'video',
          project_id: activeProjectId.value,
          ...(videoForm.connection_id ? { connection_id: videoForm.connection_id } : {}),
          model: videoForm.model,
          prompt: videoForm.prompt,
          aspect_ratio: videoForm.aspect_ratio,
          resolution: videoForm.resolution,
          seconds: videoForm.seconds,
          task_mode: videoForm.task_mode,
          ...(videoForm.model.toLowerCase() === 'grok-imagine-video-1.5' ? { grok_ref_mode: videoForm.grok_ref_mode } : {}),
          ...(videoForm.model.toLowerCase() === 'minimax-h3' ? { style: Number(videoForm.style) || 1 } : {}),
          ...(videoForm.model.toLowerCase() === 'minimax-h3' && seedNum !== undefined ? { seed: seedNum } : {}),
          filename: videoForm.filename,
          timeout: requestTimeout.value,
          ordered_reference_images: orderedReferenceImages,
          ...(orderedReferenceVideos.length ? { ordered_reference_videos: orderedReferenceVideos } : {}),
          ...(refAudios.length ? { reference_audios: refAudios } : {}),
          ...(lastFrameData ? { last_frame: lastFrameData } : {}),
        }),
      })
      agentJobsById[created.id] = created
      videoJob.value = created
      videoStartedAt.value = Date.parse(created.started_at || created.created_at || '') || Date.now()
      videoElapsed.value = 0
      mobileStudioPane.value = 'stage'
      upsertJobHistory(created)
      startPollingJob(created.id)
    } catch (innerErr) {
      releaseEphemeralMediaRefs(createdBlobRefs)
      throw innerErr
    }
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    videoSubmitting.value = false
  }
}

async function loadReferencesIntoForm(refs: Array<{ name?: string; url: string }>, append = false): Promise<number> {
  if (!Array.isArray(refs) || !refs.length) {
    if (!append) clearInputImages()
    return 0
  }
  const files: File[] = []
  for (let idx = 0; idx < refs.length; idx += 1) {
    const refItem = refs[idx]
    if (!refItem?.url) continue
    try {
      const res = await fetch(mediaFetchUrl(String(refItem.url)))
      if (!res.ok) continue
      const blob = await res.blob()
      if (!blob.size) continue
      const mime = blob.type && INPUT_IMAGE_TYPES.has(blob.type) ? blob.type : 'image/png'
      const ext = mime.includes('webp') ? 'webp' : mime.includes('jpeg') ? 'jpg' : 'png'
      const rawName = String(refItem.name || `reference-${idx + 1}`).replace(/\.[a-z0-9]+$/i, '')
      files.push(new File([blob], `${rawName}.${ext}`, { type: mime }))
    } catch {}
  }
  if (!append) clearInputImages()
  if (files.length) addInputFiles(files)
  return files.length
}

function restoreFormRatioAndSize(source: Record<string, any>) {
  const subRatio = String(source.submitted_aspect_ratio || source.aspect_ratio || '').trim()
  const subTier = String(source.submitted_image_size || source.image_size || '').trim().toUpperCase()
  if (subRatio && IMAGE_RATIOS.includes(subRatio as ImageRatio)) {
    applyQuickRatio(subRatio as ImageRatio)
    if (subTier && IMAGE_RESOLUTIONS.includes(subTier as ImageResolution)) {
      applyQuickResolution(subTier as ImageResolution)
    }
  } else if (source.size) {
    const preset = imageSizePreset(String(source.size))
    if (preset.ratio !== 'auto') applyQuickRatio(preset.ratio)
    if (preset.resolution !== 'auto') applyQuickResolution(preset.resolution)
    form.size = String(source.size)
  }
}

async function reuseArtworkRecipe(source: Record<string, any>, closeViewer = false) {
  if (closeViewer) closeImageViewer()
  try {
    let detail = source
    if ((!Array.isArray(detail.references) || !detail.references.length) && detail.job_id) {
      try {
        const fetchedJob = await api(`/api/jobs/${detail.job_id}`)
        if (fetchedJob) detail = { ...fetchedJob, ...detail, prompt: detail.prompt || fetchedJob.prompt, references: fetchedJob.references || [] }
      } catch {}
    }
    if (detail.prompt) form.prompt = String(detail.prompt)
    if (detail.connection_id) form.connection_id = String(detail.connection_id)
    if (detail.model) {
      form.model = String(detail.model)
      normalizeModel()
    }
    restoreFormRatioAndSize(detail)
    const refList = Array.isArray(detail.references) ? detail.references : []
    const loadedRefs = await loadReferencesIntoForm(refList, false)
    mobileStudioPane.value = 'controls'
    if (activeView.value !== 'create') await switchView('create')
    showToast('success', loadedRefs > 0 ? `已复用完整提示词与 ${loadedRefs} 张原始参考图` : '已复用完整提示词与画面规格')
  } catch (error: any) {
    showToast('error', error.message)
  }
}

function fillOnlyPromptFromViewer() {
  if (!selectedImage.value?.prompt) return
  form.prompt = String(selectedImage.value.prompt)
  if (selectedImage.value.model) {
    form.model = String(selectedImage.value.model)
    normalizeModel()
  }
  restoreFormRatioAndSize(selectedImage.value)
  closeImageViewer()
  mobileStudioPane.value = 'controls'
  void switchView('create')
  showToast('info', '已填入提示词与模型参数')
}

// Cross-Mode Handoff
async function sendAssetToVideo(asset: Record<string, any>) {
  closeImageViewer()
  videoJob.value = null
  clearVideoImageQueue()
  if (asset?.id) {
    videoImageQueue.value = [{
      id: `vgal-${asset.id}-${Date.now()}`,
      sourceKind: 'asset',
      name: String(asset.name || '作品首帧'),
      previewUrl: String(asset.url || asset.remote_url || ''),
      assetId: String(asset.id),
      remoteUrl: String(asset.remote_url || ''),
    }]
  } else if (asset?.url) {
    videoImageQueue.value = [{
      id: `vurl-${Date.now()}`,
      sourceKind: 'url',
      name: String(asset.name || '参考首帧'),
      previewUrl: String(asset.url),
      remoteUrl: String(asset.url),
    }]
  }
  enforceVideoResolutionCaps()
  mobileStudioPane.value = 'controls'
  if (!videoForm.prompt.trim() && asset.prompt) {
    videoForm.prompt = `保持画面主体与光影一致，镜头平稳推进：${String(asset.prompt).slice(0, 140)}`
  }
  await switchView('video')
}

async function sendAssetToImage(
  asset: Record<string, any>,
  opts: { append?: boolean; syncPrompt?: boolean; keepPicker?: boolean } = {},
) {
  closeImageViewer()
  const append = Boolean(opts.append)
  const syncPrompt = opts.syncPrompt !== undefined ? opts.syncPrompt : !append
  if (!opts.keepPicker) imageAssetPickerOpen.value = false
  try {
    const res = await fetch(mediaFetchUrl(String(asset.url)))
    const blob = await res.blob()
    const mime = blob.type && INPUT_IMAGE_TYPES.has(blob.type) ? blob.type : 'image/png'
    const file = new File([blob], String(asset.name || 'reference.png'), { type: mime })
    if (!append) clearInputImages()
    addInputFiles([file])
    if (syncPrompt && asset.prompt && !form.prompt.trim()) {
      form.prompt = String(asset.prompt)
    }
    if (!isImageJobRunning.value) job.value = null
    mobileStudioPane.value = 'controls'
    if (activeView.value !== 'create') await switchView('create')
    showToast('info', append ? `已追加至参考图 (${inputImages.value.length}/${MAX_INPUT_IMAGES})` : '已设为参考图')
  } catch (error: any) {
    showToast('error', error.message)
  }
}

function sendJobToImage(targetJob: Record<string, any>) {
  const img = targetJob?.result?.images?.[0]
  if (img) void sendAssetToImage({ id: img.id, name: `结果 ${img.index || 1}`, url: img.url, prompt: targetJob.prompt })
}

function sendJobToVideo(targetJob: Record<string, any>) {
  const img = targetJob?.result?.images?.[0]
  if (img) void sendAssetToVideo({ id: img.id, name: `结果 ${img.index || 1}`, url: img.url, remote_url: img.remote_url, prompt: targetJob.prompt })
}

// Agent Actions
async function loadAgentSessions() {
  try {
    const data = await api('/api/agent/sessions')
    agentSessions.value = data.sessions || []
    if (data.setup_prompts && typeof data.setup_prompts === 'object') {
      Object.assign(agentSetupPrompts, data.setup_prompts)
    }
    if (Array.isArray(data.runtimes) && data.runtimes.length) {
      agentRuntimes.value = localCliEnabled ? data.runtimes : (data.runtimes || []).filter((r: AgentRuntimeInfo) => r.id === 'api')
      try {
        const savedEngine = window.localStorage.getItem(agentEngineStorageKey) || ''
        if (['codex', 'claude', 'agy'].includes(savedEngine)) {
          const found = agentRuntimes.value.find((r) => r.id === savedEngine && r.available)
          if (found) agentEngine.value = savedEngine as AgentEngineId
        }
      } catch {}
      if (agentEngine.value !== 'api') {
        const cur = agentRuntimes.value.find((r) => r.id === agentEngine.value)
        if (!cur?.available) agentEngine.value = 'api'
      }
    }
    syncSelectedModels()
    syncCliModelAndEffort(agentEngine.value)
  } catch {}
}

function startNewAgentSession() {
  if (agentPollTimer) clearTimeout(agentPollTimer)
  sendingAgent.value = false
  activeAgentSession.value = null
  agentAssetPickerOpen.value = false
  agentInspectorOpen.value = false
  if (typeof window !== 'undefined' && window.innerWidth <= 960) {
    agentSidebarOpen.value = false
  }
}

function onAgentRefClick() {
  if (boardImageAssets.value.length) {
    agentAssetPickerOpen.value = !agentAssetPickerOpen.value
  } else {
    agentFileInput.value?.click()
  }
}

async function uploadAndAttachAgentFiles(rawFiles: File[]) {
  const valid = rawFiles.map(normalizedInputFile).filter((f): f is File => Boolean(f)).slice(0, 8)
  if (!valid.length) return
  try {
    uploadingAgentImage.value = true
    for (const file of valid) {
      const dataUrl = await fileData(file)
      const saved = await api('/api/gallery/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data_url: dataUrl, name: file.name }),
      })
      uploadedAgentAssets[saved.id] = saved
      if (!agentAttachedAssets.value.some((a) => a.id === saved.id)) {
        agentAttachedAssets.value = [...agentAttachedAssets.value, saved]
      }
    }
    agentAssetPickerOpen.value = false
    void loadBoardAssets()
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    uploadingAgentImage.value = false
  }
}

function onAgentFilePick(event: Event) {
  const el = event.target as HTMLInputElement
  const picked = Array.from(el.files || [])
  el.value = ''
  if (picked.length) void uploadAndAttachAgentFiles(picked)
}

function onAgentDrop(event: DragEvent) {
  agentDragOver.value = false
  const dropped = Array.from(event.dataTransfer?.files || [])
  if (dropped.length) void uploadAndAttachAgentFiles(dropped)
}

function resizeAgentComposer() {
  const el = agentInputEl.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(150, Math.max(44, el.scrollHeight))}px`
}

function attachAgentAsset(asset: Record<string, any>) {
  if (!agentAttachedAssets.value.some((a) => a.id === asset.id)) {
    agentAttachedAssets.value = [...agentAttachedAssets.value, asset]
  }
  agentAssetPickerOpen.value = false
}

function removeAgentAsset(id: string) {
  agentAttachedAssets.value = agentAttachedAssets.value.filter((a) => a.id !== id)
}

async function deleteQuickReferenceAsset(asset: Record<string, any>) {
  const id = String(asset?.id || '').trim()
  if (!id) return
  const isVid = asset?.media_type === 'video'
  boardAssets.value = boardAssets.value.filter((item) => String(item.id) !== id)
  galleryItems.value = galleryItems.value.filter((item) => String(item.id) !== id)
  gallerySelectedIds.delete(id)
  delete uploadedAgentAssets[id]
  removeAgentAsset(id)
  removeVideoImageByAssetId(id)
  removeVideoClipByAssetId(id)
  if (!boardImageAssets.value.length) {
    agentAssetPickerOpen.value = false
    imageAssetPickerOpen.value = false
    videoAssetPickerOpen.value = false
  }
  if (!boardVideoAssets.value.length) {
    videoVideoAssetPickerOpen.value = false
  }
  try {
    await api('/api/gallery/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', scope: 'ids', ids: [id], exclude_ids: [] }),
    })
    await Promise.all([loadBoardAssets(), loadStorage()])
    showToast('success', isVid ? '已删除该引用视频' : '已删除该引用图片')
  } catch (error: any) {
    await loadBoardAssets()
    showToast('error', error?.message || '删除引用失败')
  }
}

function onAgentKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    if (!isAgentRunning.value && agentDraft.value.trim()) submitAgentTurn()
  }
}

function submitAgentTurn() {
  const text = agentDraft.value.trim()
  if (!text || isAgentRunning.value) return
  const assetIds = agentAttachedAssets.value.map((a) => String(a.id))
  agentDraft.value = ''
  agentAttachedAssets.value = []
  agentAssetPickerOpen.value = false
  void nextTick(() => {
    if (agentInputEl.value) agentInputEl.value.style.height = ''
  })
  void sendAgentMessage({ message: text, assetIds })
}

function scrollAgentToBottom(smooth = true) {
  const el = agentScrollEl.value
  if (!el) return
  el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
}

function isNearBottom() {
  const el = agentScrollEl.value
  if (!el) return true
  return el.scrollHeight - el.scrollTop - el.clientHeight < 140
}

async function stopAgentTurn() {
  const sid = activeAgentSession.value?.id
  if (!sid) {
    sendingAgent.value = false
    return
  }
  if (agentPollTimer) clearTimeout(agentPollTimer)
  try {
    const sess = await api(`/api/agent/sessions/${sid}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    if (sess?.messages) activeAgentSession.value = sess
    sendingAgent.value = false
    await loadAgentSessions()
  } catch (error: any) {
    sendingAgent.value = false
    showToast('error', error.message)
  }
}

async function openAgentSession(sessionId: string) {
  try {
    if (agentPollTimer) clearTimeout(agentPollTimer)
    if (typeof window !== 'undefined' && window.innerWidth <= 960) {
      agentSidebarOpen.value = false
    }
    const sess = await api(`/api/agent/sessions/${sessionId}`)
    activeAgentSession.value = sess
    if (sess?.engine === 'api') {
      agentEngine.value = 'api'
      if (sess.reasoning_effort) agentReasoningEffort.value = String(sess.reasoning_effort)
    } else if (['codex', 'claude', 'agy'].includes(String(sess?.engine || ''))) {
      const rt = agentRuntimes.value.find((r) => r.id === sess.engine && r.available)
      if (rt) {
        agentEngine.value = sess.engine
        syncCliModelAndEffort(sess.engine)
        const savedMsgModel = cleanMsgModelLabel(sess.model)
        if (savedMsgModel) cliAgentModel.value = savedMsgModel
        if (sess.reasoning_effort) agentReasoningEffort.value = String(sess.reasoning_effort)
      }
    }
    sendingAgent.value = sess.status === 'running'
    for (const msg of sess.messages || []) {
      for (const jref of msg.jobs || []) {
        if (jref.id) void refreshAgentJobCard(jref.id)
      }
    }
    void nextTick(() => scrollAgentToBottom(false))
    if (sess.status === 'running') void pollAgentSession(sessionId)
  } catch (error: any) {
    showToast('error', error.message)
  }
}

async function deleteAgentSession(sessionId: string) {
  try {
    if (activeAgentSession.value?.id === sessionId && agentPollTimer) clearTimeout(agentPollTimer)
    await api(`/api/agent/sessions/${sessionId}/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    if (activeAgentSession.value?.id === sessionId) {
      activeAgentSession.value = null
      sendingAgent.value = false
    }
    await loadAgentSessions()
  } catch (error: any) {
    showToast('error', error.message)
  }
}

async function refreshAgentJobCard(jobId: string) {
  try {
    const j = await api(`/api/jobs/${jobId}`)
    agentJobsById[jobId] = j
    if (['queued', 'running'].includes(j.status)) startPollingJob(jobId)
  } catch {}
}

async function sendAgentMessage(payload: { message: string; assetIds: string[] }) {
  if (agentEngine.value === 'api') {
    if (!hasAnyReadyKey.value) {
      openSettings('connections')
      showToast('warning', '请先配置 API 密钥')
      return
    }
    if (!agentModel.value) {
      openSettings('connections')
      showToast('warning', '当前密钥暂无可用对话模型，请添加对话密钥')
      return
    }
  } else {
    const rt = agentRuntimes.value.find((r) => r.id === agentEngine.value)
    if (!rt?.available) {
      openCliEngineSetup(agentEngine.value)
      return
    }
  }
  try {
    sendingAgent.value = true
    const sess = await api('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: activeAgentSession.value?.id || '',
        engine: agentEngine.value,
        model: agentEngine.value === 'api' ? agentModel.value : (cliAgentModel.value || activeCliRuntime.value?.default_model || ''),
        reasoning_effort: agentReasoningEffort.value || 'auto',
        connection_id: agentConnectionId.value || '',
        message: payload.message,
        asset_ids: payload.assetIds,
        auto_approve: agentApprovalMode.value === 'auto',
        preferred_image_model: form.model || '',
        preferred_image_connection_id: form.connection_id || '',
        preferred_video_model: videoForm.model || '',
        preferred_video_connection_id: videoForm.connection_id || '',
      }),
    })
    activeAgentSession.value = sess
    await loadAgentSessions()
    void nextTick(() => scrollAgentToBottom(true))
    void pollAgentSession(sess.id)
  } catch (error: any) {
    showToast('error', error.message)
    sendingAgent.value = false
  }
}

async function pollAgentSession(sessionId: string) {
  try {
    const shouldStick = isNearBottom()
    const sess = await api(`/api/agent/sessions/${sessionId}`)
    if (activeAgentSession.value?.id === sessionId) {
      activeAgentSession.value = sess
      if (shouldStick) void nextTick(() => scrollAgentToBottom(false))
    }
    for (const msg of sess.messages || []) {
      for (const jref of msg.jobs || []) {
        if (jref.id) {
          if (!agentJobsById[jref.id]) void refreshAgentJobCard(jref.id)
          else if (['queued', 'running'].includes(agentJobsById[jref.id].status)) startPollingJob(jref.id)
        }
      }
    }
    if (sess.status === 'running') {
      if (agentPollTimer) clearTimeout(agentPollTimer)
      agentPollTimer = setTimeout(() => void pollAgentSession(sessionId), 160)
      return
    }
    if (sess.status === 'awaiting_approval') {
      sendingAgent.value = false
      agentInspectorOpen.value = true
      await loadAgentSessions()
      if (shouldStick) void nextTick(() => scrollAgentToBottom(true))
      return
    }
    sendingAgent.value = false
    await Promise.all([loadAgentSessions(), loadJobHistory(true), loadBoardAssets()])
    if (shouldStick) void nextTick(() => scrollAgentToBottom(true))
    // Refresh session list again shortly after turn completes to pick up async LLM-summarized title
    setTimeout(() => {
      void loadAgentSessions()
    }, 2600)
  } catch {
    sendingAgent.value = false
  }
}

// Job Polling
function startPollingJob(jobId: string) {
  if (!jobId || pollingJobIds.has(jobId)) return
  pollingJobIds.add(jobId)
  void pollJob(jobId)
}

async function pollJob(jobId: string, pollErrors = 0) {
  try {
    const updated = await api(`/api/jobs/${jobId}`)
    agentJobsById[jobId] = updated
    upsertJobHistory(updated)
    if (job.value?.id === jobId) {
      job.value = updated
      const jobStartMs = Date.parse(updated.started_at || updated.created_at || '') || startedAt.value
      if (['queued', 'running'].includes(updated.status)) {
        elapsed.value = Math.max(0, Math.round((Date.now() - jobStartMs) / 1000))
      } else {
        elapsed.value = Math.round(Number(updated.result?.duration_seconds) || Math.max(0, (Date.now() - jobStartMs) / 1000))
      }
    }
    if (videoJob.value?.id === jobId) {
      videoJob.value = updated
      const vidStartMs = Date.parse(updated.started_at || updated.created_at || '') || videoStartedAt.value
      if (['queued', 'running'].includes(updated.status)) {
        videoElapsed.value = Math.max(0, Math.round((Date.now() - vidStartMs) / 1000))
      } else {
        videoElapsed.value = Math.round(Number(updated.result?.duration_seconds) || Math.max(0, (Date.now() - vidStartMs) / 1000))
      }
    }
    if (['queued', 'running'].includes(updated.status)) {
      setTimeout(() => void pollJob(jobId, 0), updated.media_type === 'video' ? 2500 : 1200)
      return
    }
    pollingJobIds.delete(jobId)
    void Promise.all([loadBoardAssets(), loadProjects(), loadStorage(), loadJobHistory(true)])
    if (activeView.value === 'gallery') void resetGallery()
  } catch {
    if (pollErrors < 3) {
      setTimeout(() => void pollJob(jobId, pollErrors + 1), 2000)
      return
    }
    pollingJobIds.delete(jobId)
    submitting.value = false
    videoSubmitting.value = false
  }
}

function dismissBatchFailure(failureKey: string) {
  dismissedFailureKeys.add(failureKey)
  persistDismissedFailures()
  if (job.value && stageBatchImageCount.value === 0 && !['queued', 'running'].includes(job.value.status) && visibleBatchFailures.value.length === 0) {
    job.value = null
  }
}

function dismissAllCurrentJobErrors() {
  for (const f of visibleBatchFailures.value) {
    dismissedFailureKeys.add(f.key)
  }
  persistDismissedFailures()
  if (stageBatchImageCount.value === 0) {
    job.value = null
  }
}

async function retryFailedBatchSlot(failureKey: string) {
  const currentJob = job.value
  if (!currentJob || isImageSubmitLocked.value || ['queued', 'running'].includes(String(currentJob.status || ''))) return
  dismissedFailureKeys.add(failureKey)
  persistDismissedFailures()
  try {
    submitting.value = true
    const qualities = modelQualityOptions(currentJob.model || form.model)
    const created: Job = await api('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        continue_job_id: currentJob.id,
        media_type: 'image',
        connection_id: currentJob.connection_id || form.connection_id,
        model: currentJob.model || form.model,
        prompt: currentJob.prompt || form.prompt,
        size: currentJob.size || form.size,
        aspect_ratio: currentJob.aspect_ratio || '',
        image_size: currentJob.image_size || '',
        submitted_aspect_ratio: currentJob.submitted_aspect_ratio || currentJob.aspect_ratio || '',
        submitted_image_size: currentJob.submitted_image_size || currentJob.image_size || '',
        quality: (qualities.length && form.quality !== 'auto') ? form.quality : '',
        count: 1,
        concurrency: 1,
        timeout: requestTimeout.value,
        retries: networkRetries.value,
      }),
    })
    job.value = created
    startedAt.value = Date.now()
    elapsed.value = 0
    upsertJobHistory(created)
    startPollingJob(created.id)
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    submitting.value = false
  }
}

async function deleteHistoryJobById(jobId: string, silent = false) {
  try {
    await api(`/api/jobs/${jobId}/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    jobHistory.value = jobHistory.value.filter((item) => item.id !== jobId)
    if (job.value?.id === jobId) {
      job.value = null
      submitting.value = false
    }
    if (videoJob.value?.id === jobId) {
      videoJob.value = null
      videoSubmitting.value = false
    }
    if (!silent) showToast('success', '已移除该条创作记录')
  } catch (error: any) {
    if (!silent) showToast('error', error.message)
  }
}

function deleteHistoryJobItem(item: HistoryRecordItem) {
  void deleteHistoryJobById(item.id)
}

async function deleteHistoryJobIds(ids: string[]) {
  if (!ids.length) return
  for (const id of ids) {
    await deleteHistoryJobById(id, true)
  }
  showToast('success', `已清理 ${ids.length} 条创作记录`)
}

function deleteCurrentImageJob() {
  if (job.value?.id) void deleteHistoryJobById(job.value.id)
}

function deleteCurrentVideoJob() {
  if (videoJob.value?.id) void deleteHistoryJobById(videoJob.value.id)
}

async function refillFromImageHistory(item: HistoryRecordItem) {
  try {
    const full = await api(`/api/jobs/${item.id}`).catch(() => item)
    await reuseArtworkRecipe(full, false)
  } catch {
    if (item.full_prompt || item.prompt) form.prompt = String(item.full_prompt || item.prompt)
    if (item.model) {
      form.model = item.model
      normalizeModel()
    }
    mobileStudioPane.value = 'controls'
    showToast('info', '已回填该记录的提示词与模型')
  }
}

async function refillFromVideoHistory(item: HistoryRecordItem) {
  const full = await api(`/api/jobs/${item.id}`).catch(() => item)
  if (full.prompt) videoForm.prompt = String(full.prompt)
  if (full.model) {
    videoForm.model = String(full.model)
    normalizeVideoModel()
  }
  if (full.aspect_ratio) videoForm.aspect_ratio = String(full.aspect_ratio)
  if (full.resolution) videoForm.resolution = String(full.resolution)
  if (full.seconds) videoForm.seconds = Number(full.seconds)
  mobileStudioPane.value = 'controls'
  showToast('info', '已回填该视频记录的完整提示词与参数')
}

function summaryFromJob(value: Job): JobSummary {
  const mediaType = value.media_type || value.result?.media_type || (value.result?.videos?.length ? 'video' : 'image')
  const firstImg = value.result?.images?.[0]
  const firstVid = value.result?.videos?.[0]
  const refCount = Number(value.reference_count ?? value.references?.length ?? value.reference_ids?.length ?? 0) || 0
  return {
    id: value.id,
    media_type: mediaType,
    name: deriveSmartJobTitle(value.prompt, value.name, mediaType),
    status: value.status,
    created_at: value.created_at,
    updated_at: value.updated_at || value.completed_at || value.created_at,
    model: value.model,
    prompt: String(value.prompt || '').slice(0, 140),
    full_prompt: String(value.prompt || ''),
    submitted_aspect_ratio: String(value.submitted_aspect_ratio || value.aspect_ratio || ''),
    submitted_image_size: String(value.submitted_image_size || value.image_size || ''),
    reference_count: refCount,
    count: Number(value.result?.requested ?? value.count) || 1,
    concurrency: Number(value.concurrency) || 1,
    succeeded: Number(value.result?.succeeded ?? value.result?.images?.length ?? 0),
    failed: Number(value.result?.failed ?? value.result?.failures?.length ?? 0),
    project_id: value.project_id || activeProjectId.value || 'default',
    thumbnail_url: firstImg?.url || '',
    video_url: firstVid?.url || '',
    error: String(value.error || '').slice(0, 240),
  }
}

function upsertJobHistory(value: Job) {
  const summary = summaryFromJob(value)
  jobHistory.value = [summary, ...jobHistory.value.filter((item) => item.id !== summary.id)].slice(0, 50)
}

async function loadJobHistory(silent = false) {
  try {
    const data = await api('/api/jobs?limit=50')
    jobHistory.value = data.items || []
    for (const item of jobHistory.value) {
      if (['queued', 'running'].includes(item.status)) startPollingJob(item.id)
    }
  } catch (error: any) {
    if (!silent) showToast('error', error.message)
  }
}

async function restoreHistoryJob(item: JobSummary) {
  try {
    const restored = await api(`/api/jobs/${item.id}`)
    job.value = restored
    form.prompt = restored.prompt || ''
    if (restored.connection_id) form.connection_id = restored.connection_id
    if (restored.model) {
      form.model = restored.model
      normalizeModel()
    }
    restoreFormRatioAndSize(restored)
    form.count = Math.max(1, Number(restored.count) || 1)
    await loadReferencesIntoForm(Array.isArray(restored.references) ? restored.references : [], false)
    elapsed.value = Math.round(Number(restored.result?.duration_seconds) || 0)
    if (['queued', 'running'].includes(restored.status)) {
      startedAt.value = Date.parse(restored.started_at || restored.created_at || '') || Date.now()
      startPollingJob(restored.id)
    }
  } catch (error: any) {
    showToast('error', error.message)
  }
}

// Prompts
function preview(item: Prompt) {
  if (broken.has(item.id) || !item.preview) return ''
  return item.preview
}

function onPreviewError(item: Prompt) {
  broken.add(item.id)
}

async function loadLibrary(polling = false) {
  try {
    const wasSyncing = library.syncing
    Object.assign(library, await api('/api/library'))
    if (library.syncing) {
      if (libraryTimer) clearTimeout(libraryTimer)
      libraryTimer = setTimeout(() => void loadLibrary(true), 1400)
    } else if (polling && wasSyncing) {
      await resetPrompts()
    }
  } catch {}
}

async function requestPage(offset: number, version: number) {
  if (version !== requestVersion) return
  loadingPrompts.value = true
  const params = new URLSearchParams({ offset: String(offset), limit: String(PAGE_SIZE) })
  if (filters.keyword.trim()) params.set('keyword', filters.keyword.trim())
  if (filters.source !== 'all') params.set('source', filters.source)
  if (filters.category !== 'all') params.set('category', filters.category)
  try {
    const page = await api(`/api/prompts?${params.toString()}`)
    if (version !== requestVersion) return
    prompts.value = offset === 0 ? page.items : [...prompts.value, ...page.items]
    promptTotal.value = page.total
    categories.value = page.categories || []
    hasMore.value = page.has_more
  } finally {
    if (version === requestVersion) loadingPrompts.value = false
  }
}

async function resetPrompts() {
  const version = ++requestVersion
  prompts.value = []
  hasMore.value = true
  await requestPage(0, version)
}

async function loadNextPage() {
  if (loadingPrompts.value || !hasMore.value) return
  await requestPage(prompts.value.length, requestVersion)
}

async function refreshAll() {
  if (library.syncing) return
  library.syncing = true
  try {
    await api('/api/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    void loadLibrary(true)
  } catch {
    library.syncing = false
  }
}

function applyPromptToImage(item: Prompt) {
  if (!item.prompt) {
    openPromptDetail(item)
    return
  }
  form.prompt = item.prompt
  form.filename = item.title.replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 60) || 'generated'
  mobileStudioPane.value = 'controls'
  void switchView('create')
}

function onPromptCardAction(item: Prompt) {
  if (item.prompt) {
    applyPromptToImage(item)
  } else {
    openPromptDetail(item)
  }
}

async function runPromptVaultSearch() {
  const q = promptSkillQuery.value.trim()
  if (!q || promptSkillBusy.value) return
  if (!hasAnyReadyKey.value) {
    openSettings('connections')
    showToast('warning', '请先配置 API 密钥后再调用云端加密词库')
    return
  }
  try {
    promptSkillBusy.value = true
    const res = await api('/api/library/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: q,
        media_type: promptSkillMedia.value,
        ...(agentConnectionId.value ? { connection_id: agentConnectionId.value } : {}),
      }),
    })
    promptSkillResult.value = res
    showToast('success', `已通过 ${res.model_used || 'klong-prompt-pro'} 生成专业提示词`)
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    promptSkillBusy.value = false
  }
}

function applyCraftedPromptToImage(res: Record<string, any>) {
  if (!res?.prompt) return
  form.prompt = String(res.prompt)
  if (res.aspect_ratio && IMAGE_RATIOS.includes(res.aspect_ratio as ImageRatio)) {
    applyQuickRatio(res.aspect_ratio as ImageRatio)
  }
  mobileStudioPane.value = 'controls'
  void switchView('create')
}

function applyCraftedPromptToVideo(promptText: string) {
  if (!promptText) return
  videoForm.prompt = String(promptText)
  mobileStudioPane.value = 'controls'
  void switchView('video')
}

async function unlockOrAdaptViewerPrompt() {
  const current = selectedImage.value
  if (!current || promptUnlockBusy.value) return
  if (!hasAnyReadyKey.value) {
    openSettings('connections')
    showToast('warning', '请先配置 API 密钥后再解锁加密提示词')
    return
  }
  try {
    promptUnlockBusy.value = true
    const res = await api('/api/library/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        item_id: current.id,
        custom_twist: promptViewerTwist.value.trim(),
        media_type: 'image',
        ...(agentConnectionId.value ? { connection_id: agentConnectionId.value } : {}),
      }),
    })
    current.prompt = res.prompt
    current.locked = false
    if (!promptViewerTwist.value.trim()) {
      const card = prompts.value.find((p) => p.id === current.id)
      if (card) {
        card.prompt = res.prompt
        card.locked = false
      }
    }
    promptViewerTwist.value = ''
    showToast('success', res.cached ? '已从本地解锁缓存恢复（免重复扣费）' : '已调用密钥解锁完整提示词')
  } catch (error: any) {
    showToast('error', error.message)
  } finally {
    promptUnlockBusy.value = false
  }
}

async function applyPromptFromViewer() {
  const current = selectedImage.value
  if (!current?.prompt) return
  form.prompt = current.prompt
  if (current.url) {
    await loadReferencesIntoForm([{ name: current.name || 'prompt-ref', url: current.url }], false)
  }
  mobileStudioPane.value = 'controls'
  closeImageViewer()
  void switchView('create')
}

function openPromptDetail(item: Prompt) {
  const url = preview(item)
  promptViewerTwist.value = ''
  imageViewerSource.value = 'prompt'
  selectedImage.value = {
    id: item.id,
    media_type: 'image',
    name: item.title,
    bytes: 0,
    created_at: '',
    url: url || '',
    prompt: item.prompt || '',
    prompt_teaser: item.prompt_teaser || '',
    locked: !item.prompt,
    model: item.image_model,
  }
}

// Gallery
async function requestGalleryPage(pageNumber: number, version: number) {
  if (version !== galleryRequestVersion) return
  loadingGallery.value = true
  const limit = Number(galleryPageSize.value)
  const params = new URLSearchParams({
    offset: String((Math.max(1, pageNumber) - 1) * limit),
    limit: String(limit),
    sort: gallerySort.value,
    media_type: videoEnabled ? galleryMediaType.value : 'image',
  })
  if (galleryArchive.value !== 'all') params.set('archive', galleryArchive.value)
  if (galleryProjectFilter.value === '__starred__') {
    params.set('starred', '1')
  } else if (galleryProjectFilter.value && galleryProjectFilter.value !== 'all') {
    params.set('project_id', galleryProjectFilter.value)
  }
  if (galleryKeyword.value.trim()) params.set('keyword', galleryKeyword.value.trim())
  try {
    const page = await api(`/api/gallery?${params.toString()}`)
    if (version !== galleryRequestVersion) return
    // 视频功能关闭时，归档里不展示视频条目
    galleryItems.value = videoEnabled
      ? page.items
      : (page.items || []).filter((item: GalleryItem) => (item.media_type || 'image') !== 'video')
    galleryPage.value = page.page
    galleryPageCount.value = page.page_count
  } finally {
    if (version === galleryRequestVersion) loadingGallery.value = false
  }
}

async function resetGallery(pageNumber = 1) {
  await requestGalleryPage(pageNumber, ++galleryRequestVersion)
}

async function setGalleryMediaType(kind: 'all' | 'image' | 'video') {
  galleryMediaType.value = kind
  gallerySelectedIds.clear()
  await resetGallery(1)
}

async function goGalleryPage(pageNumber: number) {
  if (pageNumber < 1 || pageNumber > galleryPageCount.value) return
  await resetGallery(pageNumber)
  stageScrollEl.value?.scrollTo({ top: 0, behavior: 'smooth' })
}

function isGallerySelected(id: string) {
  return gallerySelectedIds.has(id)
}

function toggleGalleryItem(id: string) {
  if (gallerySelectedIds.has(id)) gallerySelectedIds.delete(id)
  else gallerySelectedIds.add(id)
}

function toggleGalleryPage() {
  const allSelected = galleryPageSelected.value
  for (const item of galleryItems.value) {
    if (allSelected) gallerySelectedIds.delete(item.id)
    else gallerySelectedIds.add(item.id)
  }
}

async function runGalleryAction(action: 'delete', singleId = '') {
  const ids = singleId ? [singleId] : [...gallerySelectedIds]
  if (!ids.length) return
  if (!await requestConfirmation({ title: `永久删除 ${ids.length} 件作品？`, message: '删除后不可恢复。', confirmLabel: '删除', tone: 'danger' })) return
  try {
    galleryMutationBusy.value = true
    await api('/api/gallery/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, scope: 'ids', ids, exclude_ids: [] }) })
    if (singleId) closeImageViewer()
    gallerySelectedIds.clear()
    await Promise.all([resetGallery(galleryPage.value), loadBoardAssets(), loadStorage()])
  } finally {
    galleryMutationBusy.value = false
  }
}

async function downloadGalleryArchive() {
  if (!gallerySelectedIds.size) return
  try {
    galleryArchiveBusy.value = true
    const blob = await (await getRuntime()).archive({ scope: 'ids', ids: [...gallerySelectedIds], exclude_ids: [] })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `klong-archive-${new Date().toISOString().slice(0, 10)}.zip`
    document.body.appendChild(link)
    link.click()
    setTimeout(() => { link.remove(); URL.revokeObjectURL(url) }, 30_000)
  } finally {
    galleryArchiveBusy.value = false
  }
}

// Helpers
async function switchView(view: WorkspaceView) {
  // 视频功能被关闭时，任何指向视频页的跳转都退回图片页
  if (view === 'video' && !videoEnabled) view = 'create'
  if (view === 'prompts' && !promptGalleryEnabled) view = 'create'
  activeView.value = view
  if (view === 'create' || view === 'video') void loadJobHistory(true)
  if (view === 'agent' || view === 'create' || view === 'video') void loadBoardAssets()
  if (view === 'gallery') await resetGallery()
  await nextTick()
  bindObserver()
}

function openGalleryImage(item: GalleryItem) {
  imageViewerSource.value = 'gallery'
  selectedImage.value = item
}

function openGeneratedImage(image: any) {
  if (!image?.url) return
  imageViewerSource.value = 'gallery'
  const refs = Array.isArray(image.references) && image.references.length
    ? image.references
    : (Array.isArray(job.value?.references) ? job.value!.references : [])
  selectedImage.value = {
    id: image.id || String(image.index || 1),
    media_type: 'image',
    name: image.output?.split(/[\\/]/).pop() || `结果 ${image.index || 1}`,
    bytes: image.bytes || 0,
    created_at: image.created_at || '',
    url: image.url,
    prompt: image.prompt || job.value?.prompt || form.prompt,
    model: image.model || job.value?.model || form.model,
    submitted_aspect_ratio: image.submitted_aspect_ratio || job.value?.submitted_aspect_ratio || job.value?.aspect_ratio,
    submitted_image_size: image.submitted_image_size || job.value?.submitted_image_size || job.value?.image_size,
    size: image.size || job.value?.size,
    references: refs,
    reference_count: refs.length,
    job_id: job.value?.id || '',
    width: image.width,
    height: image.height,
  }
}

function closeImageViewer() {
  selectedImage.value = null
}

const selectedPromptView = computed(() => renderPromptPreviewHtml(selectedImage.value?.prompt || ''))

function sourceShortName(source: any) {
  return sourceDisplay[source.id] || source.name
}
function clearFilters() {
  filters.keyword = ''
  filters.source = 'all'
  filters.category = 'all'
}
function browseSource(id: string) {
  filters.keyword = ''
  filters.category = 'all'
  filters.source = id
}
function historyItemTitle(item: JobSummary) {
  return deriveSmartJobTitle(item.prompt, item.name, item.media_type || 'image')
}
function statusLabel(value: string) {
  return ({ queued: '排队', running: '生成中', completed: '已完成', failed: '失败' } as Record<string, string>)[value] || value
}
function pixelDimensions(item: GalleryItem) {
  return item.width && item.height ? `${item.width} × ${item.height}` : ''
}
function formatBytes(value: number) {
  if (!value) return '0 B'
  return value >= 1048576 ? `${(value / 1048576).toFixed(2)} MiB` : `${Math.round(value / 1024)} KiB`
}

async function copyPrompt(value = '') {
  if (!value) return
  try { await navigator.clipboard.writeText(value); showToast('success', '已复制') } catch {}
}

function showToast(type: ToastTone, message: string) {
  const id = `${Date.now()}-${++toastSequence}`
  toasts.value.push({ id, type, message })
  setTimeout(() => removeToast(id), 3000)
}
function removeToast(id: string) {
  toasts.value = toasts.value.filter((t) => t.id !== id)
}

function requestConfirmation(options: ConfirmationOptions) {
  if (confirmationResolver) confirmationResolver(false)
  confirmation.value = {
    title: options.title,
    message: options.message,
    confirmLabel: options.confirmLabel || '确认',
    cancelLabel: options.cancelLabel || '取消',
    tone: options.tone || 'neutral',
  }
  return new Promise<boolean>((resolve) => { confirmationResolver = resolve })
}
function resolveConfirmation(confirmed: boolean) {
  const resolve = confirmationResolver
  confirmationResolver = null
  confirmation.value = null
  resolve?.(confirmed)
}

function toggleColorTheme() {
  colorTheme.value = colorTheme.value === 'dark' ? 'light' : 'dark'
  document.documentElement.dataset.theme = colorTheme.value
  document.documentElement.style.colorScheme = colorTheme.value
  try { window.localStorage.setItem(themeStorageKey, colorTheme.value) } catch {}
}

function onPasteImages(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.items || [])
    .filter((i) => i.kind === 'file')
    .map((i) => i.getAsFile())
    .filter((f): f is File => Boolean(f))
  if (!files.length) return
  if (activeView.value === 'agent') {
    event.preventDefault()
    void uploadAndAttachAgentFiles(files)
  } else if (activeView.value === 'create') {
    event.preventDefault()
    addInputFiles(files)
  } else if (activeView.value === 'video') {
    const valid = files.map(normalizedInputFile).filter((f): f is File => Boolean(f))
    if (valid.length && !isSeedanceEditOrExtend.value) {
      event.preventDefault()
      appendLocalVideoImageFiles(valid)
    }
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if (confirmation.value) resolveConfirmation(false)
  else if (canvasComposerOpen.value) canvasComposerOpen.value = false
  else if (connectionOpen.value) closeConnection()
  else if (selectedImage.value) closeImageViewer()
}

watch(() => filters.keyword, () => {
  if (filterTimer) clearTimeout(filterTimer)
  filterTimer = setTimeout(() => void resetPrompts(), 300)
})
watch(() => filters.source, () => {
  if (filters.category !== 'all') filters.category = 'all'
  void resetPrompts()
})
watch(() => filters.category, () => void resetPrompts())
watch(galleryKeyword, () => {
  if (galleryFilterTimer) clearTimeout(galleryFilterTimer)
  galleryFilterTimer = setTimeout(() => void resetGallery(1), 300)
})
watch(() => form.count, () => normalizeModel())

function bindObserver() {
  observer?.disconnect()
  if (activeView.value === 'prompts' && loadSentinel.value) observer?.observe(loadSentinel.value)
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('paste', onPasteImages)
  window.addEventListener('resize', onWindowResize, { passive: true })
  elapsedTickTimer = setInterval(() => {
    if (isImageJobRunning.value && startedAt.value > 0) {
      elapsed.value = Math.max(0, Math.round((Date.now() - startedAt.value) / 1000))
    }
    if (isVideoJobRunning.value && videoStartedAt.value > 0) {
      videoElapsed.value = Math.max(0, Math.round((Date.now() - videoStartedAt.value) / 1000))
    }
  }, 1000)
  await getRuntime()
  await Promise.all([loadSettings(), loadStorage(), loadCatalog(), loadProjects()])
  await Promise.all([loadJobHistory(true), loadAgentSessions(), loadBoardAssets()])
  await loadLibrary()
  await resetPrompts()
  await nextTick()
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting) && activeView.value === 'prompts') void loadNextPage()
    },
    { rootMargin: '500px 0px' },
  )
  bindObserver()
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('paste', onPasteImages)
  window.removeEventListener('resize', onWindowResize)
  observer?.disconnect()
  if (agentPollTimer) clearTimeout(agentPollTimer)
  if (elapsedTickTimer) clearInterval(elapsedTickTimer)
  clearInputImages()
  clearVideoImageQueue()
  clearVideoRefVideos()
  clearVideoRefAudios()
  studioRuntime?.dispose()
})
</script>
