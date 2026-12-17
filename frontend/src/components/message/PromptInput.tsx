import { useState, useRef, useEffect, useMemo, useImperativeHandle, forwardRef, memo, useCallback, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { z } from 'zod'
import { useCreateSession, useSendPrompt, useInterruptSession, useSendShell, useAgents, useSkills } from '@/hooks/useOpenCode'
import { useCommands } from '@/hooks/useCommands'
import { useCommandHandler } from '@/hooks/useCommandHandler'
import { useFileSearch } from '@/hooks/useFileSearch'
import { useModelSelection } from '@/hooks/useModelSelection'
import { useVariants } from '@/hooks/useVariants'
import { useSessionAgent } from '@/hooks/useSessionAgent'
import { useSttAvailability } from '@/hooks/useSTT'

import { useUserBash } from '@/stores/userBashStore'
import { useSessionAgentStore } from '@/stores/sessionAgentStore'
import { useSendErrorStore } from '@/stores/sendErrorStore'
import { useComposerDraftStore, type ComposerDraft } from '@/stores/composerDraftStore'
import { usePromptHistoryStore } from '@/stores/promptHistoryStore'
import { useVoiceRequestStore } from '@/stores/voiceRequestStore'
import { useRecentCommandsStore } from '@/stores/recentCommandsStore'
import { useHasBackgroundActivity, useSessionStatusForSession } from '@/stores/sessionStatusStore'
import { useTouchTapSelect } from '@/hooks/useTouchTapSelect'
import { useMobile } from '@/hooks/useMobile'
import { FINE_POINTER_MEDIA_QUERY, useMediaQuery } from '@/hooks/useMediaQuery'

import { usePermissions } from '@/contexts/event-context'
import { useOpenCodeServerId } from '@/contexts/opencode-server-context'
import { X, Mic, ChevronDown, Loader2, Paperclip } from 'lucide-react'

import { SquareFill } from '@/components/ui/square-fill'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ComposerRequestDock } from '@/components/session/ComposerRequestDock'

import { PromptSuggestions, type PromptSuggestion, type PromptSuggestionsPlacement } from './PromptSuggestions'
import { ComposerActivityBar } from './ComposerActivityBar'
import { SessionConfigMenu } from './SessionConfigMenu'
import { AgentPickerList, SessionMenuItem } from './AgentPickerList'
import { capitalize, handleMenuKeyDown, rowClassName } from './sessionMenuItems'
import { resolveDelivery, type ComposerDelivery } from './composerDelivery'
import { deleteMentionTokenBefore } from './mentionTokens'
import { ComposerModelPanel } from './ComposerModelPanel'
import { ComposerPlusMenu } from './ComposerPlusMenu'
import { PastedTextCards } from './PastedTextCards'
import { composePromptWithPastedTexts, shouldConvertPaste } from './pastedText'
import { VoiceConversation, type VoiceConversationFactory, type VoiceConversationHandle } from './VoiceConversation'
import { useDictation } from './useDictation'
import { DictationScopeBar } from './DictationScopeBar'
import { dictationGesture, initialDictationGesture, type DictationGestureEvent, type DictationPhase } from './dictationGesture'
import { useSessionGoal, useSessionGoalCommand } from '@/hooks/useSessionGoals'
import { detectMentionTrigger, parsePromptToInput, getFilename, getDirectory, type MentionItem, type ParsedPromptInput } from '@/lib/promptParser'
import { matchText, rankByMatch, type MatchRange } from '@/lib/fuzzyMatch'
import { getNextPrimaryAgentId, getPrimaryAgents } from '@/lib/primaryAgents'
import { getAgentStyleVars } from '@/lib/agent-colors'
import { getNextFavoriteModel } from '@/lib/favoriteModels'
import { randomId } from '@/lib/utils'
import { showToast } from '@/lib/toast'
import { findModelInfo, formatOpenCodeModelRef, isGoalOpen, isSameModelSelection, parseOpenCodeModelRef } from '@opencode-manager/shared/opencode'
import { useProviders } from '@/hooks/useProviders'


import type { CommandInfo, SessionInfo } from '@opencode-manager/shared/opencode'
import type { FileAttachmentInfo, ImageAttachment } from '@/api/types'
import { isBuiltinCommand, type CommandActions, type PageCommandActions } from '@/lib/builtinCommands'

const ACCEPTED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/heic", "image/heif"]

function parseCommandPrompt(value: string): { name: string; args?: string } | null {
  const match = value.match(/^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/)
  return match ? { name: match[1], args: match[2] } : null
}


const revokeBlobUrls = (attachments: ImageAttachment[]) => {
  attachments.forEach((attachment) => {
    if (attachment.dataUrl.startsWith('blob:')) {
      URL.revokeObjectURL(attachment.dataUrl)
    }
  })
}

const runAfterSend = async (send: Promise<unknown>, onSent: () => void, onFailed?: () => void) => {
  try {
    await send
  } catch {
    onFailed?.()
    return
  }
  onSent()
}

const ACCEPTED_FILE_TYPES = [...ACCEPTED_IMAGE_TYPES, "application/pdf"]

const COMMAND_TRIGGER_PATTERN = /(^|\s)\/([a-zA-Z0-9_-]*)$/
const FILE_FALLBACK_MATCH_TIER = 4
const KEYBAR_HIDE_DELAY_MS = 250
const DELIVERY_LONG_PRESS_MS = 500
const MIN_HOLD_RECORDING_MS = 150
const DRAFT_TRIGGER_HINT = 'Available after the first message'

type KeybarKey = 'command' | 'mention' | 'bash'
type ComposerMode = 'command' | 'mention' | 'bash'

const KEYBAR_KEYS: Array<{ id: KeybarKey, symbol: string, label: string }> = [
  { id: 'command', symbol: '/', label: 'cmd' },
  { id: 'mention', symbol: '@', label: 'mention' },
  { id: 'bash', symbol: '!', label: 'bash' },
]

const COMPOSER_MODE_STYLES = {
  command: {
    label: 'COMMAND',
    frame: 'ring-1 ring-primary/40 shadow-lg shadow-primary/20',
    badge: 'bg-primary text-primary-foreground',
    key: 'bg-primary text-primary-foreground border-primary',
  },
  mention: {
    label: 'MENTION',
    frame: 'ring-1 ring-success/40 shadow-lg shadow-success/20',
    badge: 'bg-success text-success-foreground',
    key: 'bg-success text-success-foreground border-success',
  },
  bash: {
    label: 'BASH',
    frame: 'ring-1 ring-warning/40 shadow-lg shadow-warning/20',
    badge: 'bg-warning text-warning-foreground',
    key: 'bg-warning text-warning-foreground border-warning',
  },
} satisfies Record<ComposerMode, { label: string, frame: string, badge: string, key: string }>

const shiftRanges = (ranges: MatchRange[], offset: number): MatchRange[] =>
  ranges.map(([start, end]) => [start + offset, end + offset])


export interface PromptInputHandle {
  setPromptValue: (value: string) => void
  clearPrompt: () => void
  triggerFileUpload: () => void
  openModelPicker: () => void
  cycleAgent: () => void
  cycleVariant: () => void
  cycleFavoriteModel: () => void
}

export interface NewSessionDraftInput {
  directory: string
  serverId: string
  onCreated: (session: SessionInfo) => void
}

interface PromptInputProps {
  directory?: string
  goalDirectory: string | undefined
  sessionID: string
  onVoiceConversationActiveChange?: (active: boolean) => void
  onSuggestionsOpenChange?: (open: boolean) => void
  isSessionActive?: boolean
  isStreamingResponse?: boolean
  onScrollToBottom: () => void
  commandActions: PageCommandActions
  onPromptChange?: (hasContent: boolean) => void
  voiceConversation?: VoiceConversationFactory
  trailingAction?: ReactNode
  newSession?: NewSessionDraftInput
  onFocusChange?: (focused: boolean) => void
}

export const PromptInput = memo(forwardRef<PromptInputHandle, PromptInputProps>(function PromptInput({ 
  directory,
  goalDirectory,
  sessionID,
  onVoiceConversationActiveChange,
  onSuggestionsOpenChange,
  isSessionActive = false,
  isStreamingResponse = false,
  onScrollToBottom,
  commandActions,
  onPromptChange,
  voiceConversation,
  trailingAction,
  newSession,
  onFocusChange
}, ref) {
  const isDraft = newSession !== undefined
  const sessionLookupID = isDraft ? undefined : sessionID
  const [restoredDraft] = useState(() => useComposerDraftStore.getState().getDraft(sessionID))
  const [prompt, setPrompt] = useState(restoredDraft.prompt)
  const [isBashMode, setIsBashMode] = useState(restoredDraft.isBashMode)
  const [isGoalArmed, setIsGoalArmed] = useState(false)
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [suggestionQuery, setSuggestionQuery] = useState('')
  const [attachedFiles, setAttachedFiles] = useState(restoredDraft.attachedFiles)
  const [imageAttachments, setImageAttachments] = useState(restoredDraft.imageAttachments)
  const [pastedTexts, setPastedTexts] = useState(restoredDraft.pastedTexts)
  const [isDragging, setIsDragging] = useState(false)
  const [isModelPickerOpen, setIsModelPickerOpen] = useState(false)
  const [isAgentPickerOpen, setIsAgentPickerOpen] = useState(false)
  const [showMentionSuggestions, setShowMentionSuggestions] = useState(false)
  const [mentionQuery, setMentionQuery] = useState('')
  const [mentionRange, setMentionRange] = useState<{ start: number, end: number } | null>(null)
  const [selectedMentionIndex, setSelectedMentionIndex] = useState(0)
  const [selectedCommandIndex, setSelectedCommandIndex] = useState(0)
  const [historyIndex, setHistoryIndex] = useState<number | null>(null)
  const [savedPrompt, setSavedPrompt] = useState<string | null>(null)
  const [localMode, setLocalMode] = useState<string | null>(null)
  const [isPromptFocused, setIsPromptFocused] = useState(isDraft)
  const [isVoiceActive, setIsVoiceActive] = useState(false)
  const [isDeliveryMenuOpen, setIsDeliveryMenuOpen] = useState(false)
  const [dictationPhase, setDictationPhase] = useState<DictationPhase>('idle')
  const dictationGestureRef = useRef(initialDictationGesture)
  const {
    start: startDictation,
    finish: finishDictation,
    cancel: abortDictation,
    isProcessing: isDictationProcessing,
    isStarting: isDictationStarting,
    isRecording: isDictationRecording,
  } = useDictation()
  const dictationRecordingStartedAtRef = useRef(0)

  useEffect(() => {
    if (isDictationRecording) {
      if (dictationRecordingStartedAtRef.current === 0) {
        dictationRecordingStartedAtRef.current = Date.now()
      }
    } else {
      dictationRecordingStartedAtRef.current = 0
    }
  }, [isDictationRecording])
  const voiceRef = useRef<VoiceConversationHandle>(null)
  const deliveryLongPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const deliveryLongPressFiredRef = useRef(false)
  const promptBlurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingCommandSubmitRef = useRef(false)
  const draftHintShownRef = useRef(false)
  const draftSessionRef = useRef<Promise<SessionInfo> | null>(null)
  const notifiedDraftSessionRef = useRef<string | null>(null)
  const voiceHandoffRef = useRef(false)
  const handleSubmitRef = useRef<(choice?: ComposerDelivery) => void>(() => {})
  const promptRef = useRef(prompt)
  const attachedFilesRef = useRef(attachedFiles)
  const imageAttachmentsRef = useRef(imageAttachments)
  const pastedTextsRef = useRef(pastedTexts)

  const sttAvailability = useSttAvailability()

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const hasFinePointer = useMediaQuery(FINE_POINTER_MEDIA_QUERY)
  const isMobile = useMobile()

  useEffect(() => {
    if (!hasFinePointer) return
    const activeElement = document.activeElement
    if (activeElement && activeElement !== document.body) return
    textareaRef.current?.focus()
  }, [hasFinePointer, sessionID])

  useEffect(() => {
    promptRef.current = prompt
    attachedFilesRef.current = attachedFiles
    imageAttachmentsRef.current = imageAttachments
    pastedTextsRef.current = pastedTexts
  }, [attachedFiles, imageAttachments, pastedTexts, prompt])

  const saveDraft = useComposerDraftStore((state) => state.saveDraft)
  const clearDraft = useComposerDraftStore((state) => state.clearDraft)
  const clearDraftIfUnchanged = useComposerDraftStore((state) => state.clearDraftIfUnchanged)
  const incomingAttachments = useComposerDraftStore((state) => state.incoming[sessionID])
  const takeIncoming = useComposerDraftStore((state) => state.takeIncoming)
  const voiceRequested = useVoiceRequestStore((state) => state.requested)
  const requestVoice = useVoiceRequestStore((state) => state.request)
  const consumeVoiceRequest = useVoiceRequestStore((state) => state.consume)

  useEffect(() => {
    if (!incomingAttachments || incomingAttachments.length === 0) return
    const attachments = takeIncoming(sessionID)
    if (attachments.length === 0) return
    setImageAttachments((previous) => [...previous, ...attachments])
  }, [incomingAttachments, sessionID, takeIncoming])

  useEffect(() => {
    voiceHandoffRef.current = false
  }, [sessionID])

  useEffect(() => {
    if (!voiceRequested) return
    if (voiceHandoffRef.current) return
    if (!consumeVoiceRequest()) return
    voiceRef.current?.start()
  }, [consumeVoiceRequest, sessionID, voiceRequested])

  useEffect(() => {
    if (prompt === '' && !isBashMode && attachedFiles.size === 0 && imageAttachments.length === 0 && pastedTexts.length === 0) {
      clearDraft(sessionID)
      return
    }
    saveDraft(sessionID, { prompt, isBashMode, attachedFiles, imageAttachments, pastedTexts })
  }, [sessionID, prompt, isBashMode, attachedFiles, imageAttachments, pastedTexts, saveDraft, clearDraft])

  const clearSubmittedPrompt = useCallback((submittedPrompt: string, submittedAttachedFiles: Map<string, FileAttachmentInfo>, submittedImageAttachments: ImageAttachment[], submittedPastedTexts: string[], options?: { keepAttachments?: boolean }) => {
    if (
      promptRef.current !== submittedPrompt ||
      attachedFilesRef.current !== submittedAttachedFiles ||
      imageAttachmentsRef.current !== submittedImageAttachments ||
      pastedTextsRef.current !== submittedPastedTexts
    ) {
      return
    }

    setPrompt('')
    if (!options?.keepAttachments) {
      setPastedTexts([])
      setAttachedFiles(new Map())
      revokeBlobUrls(submittedImageAttachments)
      setImageAttachments([])
    }
  }, [])

  const completeSubmittedDraft = useCallback((submitted: ComposerDraft, options?: { keepAttachments?: boolean }) => {
    clearDraftIfUnchanged(sessionID, submitted, options)
    clearSubmittedPrompt(submitted.prompt, submitted.attachedFiles, submitted.imageAttachments, submitted.pastedTexts, options)
    usePromptHistoryStore.getState().addPrompt(sessionID, submitted.prompt)
  }, [sessionID, clearDraftIfUnchanged, clearSubmittedPrompt])

  const pendingConfirmClearRef = useRef<{
    prompt: string
    files: Map<string, FileAttachmentInfo>
    images: ImageAttachment[]
    pastedTexts: string[]
  } | null>(null)

  useEffect(() => {
    if (!isStreamingResponse) return
    const pending = pendingConfirmClearRef.current
    if (!pending) return
    pendingConfirmClearRef.current = null
    clearSubmittedPrompt(pending.prompt, pending.files, pending.images, pending.pastedTexts)
  }, [isStreamingResponse, clearSubmittedPrompt])

  const openFilePicker = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const sessionAgent = useSessionAgent(sessionLookupID, directory)
  const hasBackgroundActivity = useHasBackgroundActivity(sessionID)
  const serverId = useOpenCodeServerId()
  const currentMode = localMode ?? sessionAgent.agent
  const setStoredAgent = useSessionAgentStore((s) => s.setAgent)
  const sendPrompt = useSendPrompt(directory, newSession?.serverId)
  const createDraftSession = useCreateSession(newSession?.directory, undefined, newSession?.serverId)
  const sendShell = useSendShell(directory)
  const goalCommand = useSessionGoalCommand(directory)
  const isPromptSubmitPending = sendPrompt.isPending || sendShell.isPending || goalCommand.isPending
  const interruptSession = useInterruptSession()
  const { data: goalRead } = useSessionGoal(sessionLookupID ?? '', isDraft ? undefined : goalDirectory)
  const { searchCommands, findCommand, recentNames } = useCommands({ directory, isDraft })
  const recordCommand = useRecentCommandsStore((state) => state.recordCommand)
  const isExactCommandPrompt = (value: string) => {
    const commandPrompt = parseCommandPrompt(value)
    return Boolean(commandPrompt && findCommand(commandPrompt.name))
  }
  
  const { files: searchResults } = useFileSearch(
    mentionQuery,
    showMentionSuggestions,
    directory
  )
  
  const { data: agents = [] } = useAgents(directory)
  const { data: skills = [] } = useSkills(directory)
  const mentionableAgents = useMemo(
    () => agents.filter((agent) => !agent.hidden && agent.mode !== 'primary'),
    [agents],
  )
  const agentNames = useMemo(() => agents.map((agent) => agent.name), [agents])
  const skillIds = useMemo(() => skills.map((skill) => skill.id), [skills])
  const failedPrompt = useSendErrorStore((state) => state.errors[sessionID]?.failedPrompt)
  const restoredFailedPromptRef = useRef<string | null>(null)

  useEffect(() => {
    if (failedPrompt) {
      if (restoredFailedPromptRef.current === failedPrompt) return
      restoredFailedPromptRef.current = failedPrompt
      if (promptRef.current) return
      setPrompt(failedPrompt)
      textareaRef.current?.focus()
      return
    }
    if (restoredFailedPromptRef.current !== null) {
      if (promptRef.current === restoredFailedPromptRef.current) {
        setPrompt('')
      }
      restoredFailedPromptRef.current = null
    }
  }, [failedPrompt])
  
  const mentionSuggestions = useMemo((): PromptSuggestion<MentionItem>[] => {
    const agentMatches = rankByMatch(mentionableAgents, mentionQuery, {
      getName: (agent) => agent.name,
      getDescription: (agent) => agent.description,
    }).map(({ item, tier, ranges }) => ({
      tier,
      suggestion: {
        key: `agent-${item.name}`,
        value: { type: 'agent', value: item.name } satisfies MentionItem,
        kind: 'agent' as const,
        label: item.name,
        ranges,
        detail: item.description || 'Agent',
        tag: 'agent',
      },
    }))

    const skillMatches = rankByMatch(skills, mentionQuery, {
      getName: (skill) => skill.id,
      getDescription: (skill) => skill.description,
    }).map(({ item, tier, ranges }) => ({
      tier,
      suggestion: {
        key: `skill-${item.id}`,
        value: { type: 'skill', value: item.id } satisfies MentionItem,
        kind: 'skill' as const,
        label: item.id,
        ranges,
        detail: item.description || item.name,
        tag: 'skill',
      },
    }))

    const fileMatches = searchResults.map((file) => {
      const label = getFilename(file)
      const match = matchText(mentionQuery, label)
      return {
        tier: match?.tier ?? FILE_FALLBACK_MATCH_TIER,
        suggestion: {
          key: `file-${file}`,
          value: { type: 'file', value: file } satisfies MentionItem,
          kind: 'file' as const,
          label,
          ranges: match?.ranges ?? [],
          detail: getDirectory(file),
          tag: 'file',
        },
      }
    })

    return [...agentMatches, ...skillMatches, ...fileMatches]
      .sort((a, b) => a.tier - b.tier)
      .map(({ suggestion }) => suggestion)
  }, [mentionableAgents, skills, searchResults, mentionQuery])

  const commandSuggestions = useMemo((): PromptSuggestion<CommandInfo>[] =>
    searchCommands(suggestionQuery).map(({ item, ranges }) => ({
      key: item.name,
      value: item,
      kind: 'command',
      label: `/${item.name}`,
      ranges: shiftRanges(ranges, 1),
      detail: item.description,
      tag: !suggestionQuery && recentNames.includes(item.name) ? 'recent' : undefined,
    })),
  [searchCommands, suggestionQuery, recentNames])
  

  const addUserBashCommand = useUserBash((s) => s.addUserBashCommand)

  const showDraftHint = useCallback(() => {
    if (draftHintShownRef.current) return
    draftHintShownRef.current = true
    showToast.info(DRAFT_TRIGGER_HINT)
  }, [])

  const notifyDraftCreated = useCallback((session: SessionInfo | null) => {
    if (!newSession || !session) return
    if (notifiedDraftSessionRef.current === session.id) return
    notifiedDraftSessionRef.current = session.id
    if (isVoiceActive) {
      voiceHandoffRef.current = true
      requestVoice()
    }
    clearDraft(sessionID)
    const draftHistory = usePromptHistoryStore.getState().histories[sessionID]
    if (draftHistory && draftHistory.length > 0) {
      const store = usePromptHistoryStore.getState()
      const existing = store.histories[session.id] ?? []
      const merged = [...new Set([...existing, ...draftHistory])].slice(-50)
      usePromptHistoryStore.setState((state) => ({
        histories: { ...state.histories, [session.id]: merged },
      }))
    }
    newSession.onCreated(session)
  }, [clearDraft, isVoiceActive, newSession, requestVoice, sessionID])

  const startArmedGoal = async (parsed: ParsedPromptInput): Promise<boolean> => {
    try {
      await goalCommand.mutateAsync({
        sessionID,
        text: parsed.text,
        files: parsed.files,
        agents: parsed.agents,
        skills: parsed.skills,
        model: modelRef ?? undefined,
        agent: currentMode,
      })
    } catch {
      return false
    }
    setIsGoalArmed(false)
    return true
  }

  const handleSubmit = async (choice?: ComposerDelivery) => {
    if (!isModelReady) return
    const composedPrompt = composePromptWithPastedTexts(prompt, pastedTexts)
    if (isGoalArmed && composedPrompt.trim().length === 0) {
      showToast.error('Enter an objective for the goal')
      return
    }
    if (!composedPrompt.trim() && imageAttachments.length === 0) return
    if (goalCommand.isPending) return

    if (!isStreamingResponse && isPromptSubmitPending) return

    const commandPrompt = parseCommandPrompt(prompt)
    const matchedCommand = commandPrompt ? findCommand(commandPrompt.name) : undefined
    const commandInput = matchedCommand && commandPrompt
      ? parsePromptToInput(
          composePromptWithPastedTexts(commandPrompt.args?.trim() || '', pastedTexts),
          attachedFiles,
          agentNames,
          skillIds,
          imageAttachments,
        )
      : undefined

    const submitServerCommand = (
      command: CommandInfo,
      parsed: ParsedPromptInput,
      targetSessionID: string,
      draftSession: SessionInfo | null,
      delivery?: ComposerDelivery,
    ) => {
      recordCommand(command.name)
      const submitted: ComposerDraft = { prompt, isBashMode, attachedFiles, imageAttachments, pastedTexts }
      void executeCommand(command, {
        text: parsed.text,
        files: parsed.files,
        agents: parsed.agents,
        skills: parsed.skills,
        delivery,
      }, targetSessionID).then((shouldClear) => {
        if (!shouldClear) return
        completeSubmittedDraft(submitted)
        setStoredAgent(targetSessionID, currentMode)
        notifyDraftCreated(draftSession)
      })
    }

    if (matchedCommand && commandInput && isBuiltinCommand(matchedCommand)) {
      recordCommand(matchedCommand.name)
      const submitted: ComposerDraft = { prompt, isBashMode, attachedFiles, imageAttachments, pastedTexts }

      void executeCommand(matchedCommand, {
        text: commandInput.text,
        files: commandInput.files,
        agents: commandInput.agents,
        skills: commandInput.skills,
      }).then((shouldClear) => {
        if (!shouldClear) return
        const keepAttachments = submitted.attachedFiles.size > 0 || submitted.imageAttachments.length > 0
        if (keepAttachments) {
          completeSubmittedDraft(submitted, { keepAttachments: true })
          showToast.info('Built-in commands do not use attachments; they were kept')
          return
        }
        completeSubmittedDraft(submitted)
      })
      return
    }

    if (isStreamingResponse) {
      onScrollToBottom()
      const submitted: ComposerDraft = { prompt, isBashMode, attachedFiles, imageAttachments, pastedTexts }
      if (matchedCommand && commandInput && !isBashMode) {
        submitServerCommand(
          matchedCommand,
          commandInput,
          sessionID,
          null,
          resolveDelivery({ isMobile, isStreaming: isStreamingResponse, choice }),
        )
        return
      }
      const parsed = parsePromptToInput(composedPrompt, attachedFiles, agentNames, skillIds, imageAttachments)
      if (isGoalArmed && !isBashMode) {
        const goalStarted = await startArmedGoal(parsed)
        if (!goalStarted) return
        setStoredAgent(sessionID, currentMode)
        completeSubmittedDraft(submitted)
        return
      }
      void runAfterSend(
        sendPrompt.mutateAsync({
          sessionID,
          text: parsed.text,
          files: parsed.files,
          agents: parsed.agents,
          skills: parsed.skills,
          model: modelRef ?? undefined,
          agent: currentMode,
          delivery: resolveDelivery({ isMobile, isStreaming: isStreamingResponse, choice }),
        }),
        () => completeSubmittedDraft(submitted),
      )
      setStoredAgent(sessionID, currentMode)
      return
    }

    let draftSession: SessionInfo | null = null
    if (isDraft) {
      try {
        draftSession = await ensureDraftSession()
      } catch {
        return
      }
    }
    const targetSessionID = draftSession?.id ?? sessionID

    if (isBashMode) {
      const command = prompt.startsWith('!') ? prompt.slice(1) : prompt
      addUserBashCommand(command)
      const submitted: ComposerDraft = { prompt, isBashMode, attachedFiles, imageAttachments, pastedTexts }
      void runAfterSend(
        sendShell.mutateAsync({ sessionID: targetSessionID, command }),
        () => {
          clearDraftIfUnchanged(sessionID, submitted, { keepAttachments: true })
          if (promptRef.current !== submitted.prompt) return
          setPrompt('')
          setIsBashMode(false)
          notifyDraftCreated(draftSession)
        },
      )
      setStoredAgent(targetSessionID, currentMode)
      return
    }

    if (matchedCommand && commandInput) {
      submitServerCommand(matchedCommand, commandInput, targetSessionID, draftSession)
      return
    }

    const parsed = parsePromptToInput(composedPrompt, attachedFiles, agentNames, skillIds, imageAttachments)
    const submitted: ComposerDraft = { prompt, isBashMode, attachedFiles, imageAttachments, pastedTexts }

    if (isGoalArmed && !isDraft) {
      const goalStarted = await startArmedGoal(parsed)
      if (!goalStarted) return
      setStoredAgent(targetSessionID, currentMode)
      completeSubmittedDraft(submitted)
      return
    }

    pendingConfirmClearRef.current = {
      prompt: submitted.prompt,
      files: submitted.attachedFiles,
      images: submitted.imageAttachments,
      pastedTexts: submitted.pastedTexts
    }

    void runAfterSend(
      sendPrompt.mutateAsync({
        sessionID: targetSessionID,
        text: parsed.text,
        files: parsed.files,
        agents: parsed.agents,
        skills: parsed.skills,
        model: modelRef ?? undefined,
        agent: currentMode,
      }),
      () => {
        pendingConfirmClearRef.current = null
        completeSubmittedDraft(submitted)
        notifyDraftCreated(draftSession)
      },
      () => {
        pendingConfirmClearRef.current = null
      },
    )

    onScrollToBottom()

    setStoredAgent(targetSessionID, currentMode)
  }

  handleSubmitRef.current = handleSubmit

  const interruptTurn = useCallback(
    (): Promise<void> =>
      new Promise((resolve) => {
        interruptSession.mutate(sessionID, { onSettled: () => resolve() })
      }),
    [interruptSession, sessionID],
  )

  const handleStop = () => {
    void interruptTurn()
  }

  const clearDeliveryLongPress = useCallback(() => {
    if (deliveryLongPressTimerRef.current) clearTimeout(deliveryLongPressTimerRef.current)
    deliveryLongPressTimerRef.current = null
  }, [])

  useEffect(() => clearDeliveryLongPress, [clearDeliveryLongPress])

  const startDeliveryLongPress = () => {
    deliveryLongPressFiredRef.current = false
    clearDeliveryLongPress()
    deliveryLongPressTimerRef.current = setTimeout(() => {
      deliveryLongPressFiredRef.current = true
      setIsDeliveryMenuOpen(true)
    }, DELIVERY_LONG_PRESS_MS)
  }

  const handleDeliverySend = () => {
    if (deliveryLongPressFiredRef.current) {
      deliveryLongPressFiredRef.current = false
      return
    }
    void handleSubmit()
  }

  const focusPromptAt = useCallback((cursorPosition: number) => {
    setTimeout(() => {
      if (!textareaRef.current) return
      textareaRef.current.focus()
      textareaRef.current.setSelectionRange(cursorPosition, cursorPosition)
      textareaRef.current.scrollTop = textareaRef.current.scrollHeight
    }, 0)
  }, [])

  const handleCommandSelect = useCallback((command: CommandInfo, submitAfterInsert = false) => {
    if (!textareaRef.current) return

    setShowSuggestions(false)
    setSuggestionQuery('')

    const cursorPosition = textareaRef.current.selectionStart
    const commandMatch = prompt.slice(0, cursorPosition).match(COMMAND_TRIGGER_PATTERN)

    const beforeCommand = commandMatch ? prompt.slice(0, (commandMatch.index ?? 0) + commandMatch[1].length) : ''
    const afterCommand = commandMatch ? prompt.slice(cursorPosition) : ''
    const newPrompt = beforeCommand + '/' + command.name + ' ' + afterCommand

    if (submitAfterInsert && newPrompt === prompt) {
      handleSubmitRef.current()
      return
    }

    pendingCommandSubmitRef.current = submitAfterInsert
    setPrompt(newPrompt)
    if (!submitAfterInsert) focusPromptAt(beforeCommand.length + command.name.length + 2)
  }, [prompt, focusPromptAt])

  const handleCommandSwipe = useCallback((command: CommandInfo) => {
    handleCommandSelect(command, true)
  }, [handleCommandSelect])

  useEffect(() => {
    if (!pendingCommandSubmitRef.current) return
    pendingCommandSubmitRef.current = false
    handleSubmitRef.current()
  }, [prompt])

  const insertFileMention = useCallback((filePath: string, range: { start: number, end: number }) => {
    const filename = getFilename(filePath)
    const beforeMention = prompt.slice(0, range.start)
    const afterMention = prompt.slice(range.end)
    const newPrompt = beforeMention + '@' + filename + ' ' + afterMention

    setPrompt(newPrompt)

    const absolutePath = filePath.startsWith('/')
      ? filePath
      : directory
        ? `${directory}/${filePath}`
        : filePath

    setAttachedFiles(prev => {
      const next = new Map(prev)
      next.set(filename.toLowerCase(), {
        path: absolutePath,
        name: filename
      })
      return next
    })

    focusPromptAt(beforeMention.length + filename.length + 2)
  }, [directory, prompt, focusPromptAt])

  const handleMentionSelect = (item: MentionItem) => {
    if (!mentionRange || !textareaRef.current) return
    
    const beforeMention = prompt.slice(0, mentionRange.start)
    const afterMention = prompt.slice(mentionRange.end)
    
    if (item.type === 'file') {
      insertFileMention(item.value, mentionRange)
    } else {
      setPrompt(beforeMention + '@' + item.value + ' ' + afterMention)
      focusPromptAt(beforeMention.length + item.value.length + 2)
    }
    
    setShowMentionSuggestions(false)
    setMentionQuery('')
    setMentionRange(null)
  }

  const addImageAttachment = (file: File) => {
    try {
      const reader = new FileReader()
      
      reader.onloadend = () => {
        try {
          if (reader.readyState !== 2) return
          
          const parsedResult = z.string().safeParse(reader.result)
          const dataUrl = parsedResult.success ? parsedResult.data : ''
          
          if (!dataUrl) {
            const blobUrl = URL.createObjectURL(file)
            const attachment: ImageAttachment = {
              id: randomId(),
              filename: file.name,
              mime: file.type || 'image/png',
              dataUrl: blobUrl,
            }
            setImageAttachments((prev) => [...prev, attachment])
            return
          }
          
          const attachment: ImageAttachment = {
            id: randomId(),
            filename: file.name,
            mime: file.type || 'image/png',
            dataUrl,
          }
          setImageAttachments((prev) => [...prev, attachment])
        } catch (innerError) {
          console.error('Error inside onloadend:', innerError)
        }
      }
      
      reader.onerror = () => {
        console.error('FileReader error:', reader.error?.message)
      }
      
      reader.readAsDataURL(file)
    } catch (error) {
      console.error('Error reading file:', error)
    }
  }

  const removeImageAttachment = (id: string) => {
    setImageAttachments((prev) => {
      const attachment = prev.find((a) => a.id === id)
      if (attachment?.dataUrl.startsWith('blob:')) {
        URL.revokeObjectURL(attachment.dataUrl)
      }
      return prev.filter((a) => a.id !== id)
    })
  }

  const removePastedText = (index: number) => {
    setPastedTexts((previous) => previous.filter((_, currentIndex) => currentIndex !== index))
  }

  const addFileAttachment = (file: File) => {
    if (ACCEPTED_FILE_TYPES.includes(file.type)) {
      addImageAttachment(file)
    } else {
      showToast.error(`Only images and PDFs can be attached (${file.name})`)
    }
  }

  const handlePaste = async (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const clipboardData = event.clipboardData
    if (!clipboardData) return

    const pastedPlainText = clipboardData.getData('text/plain')
    const isCommandPrompt = parseCommandPrompt(prompt) !== null
    if (isMobile && !isBashMode && !isCommandPrompt && shouldConvertPaste(pastedPlainText)) {
      event.preventDefault()
      setPastedTexts((previous) => [...previous, pastedPlainText])
      return
    }

    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !('MSStream' in window)
    const isSecureContext = window.isSecureContext || (window.location.protocol === 'http:' && window.location.hostname === 'localhost')

if (isIOS && isSecureContext && navigator.clipboard && navigator.clipboard.read) {
      try {
        const text = await navigator.clipboard.readText()
        if (text && text.trim()) {
          return
        }
      } catch {
      }

      event.preventDefault()

      try {
        const clipboardItems = await navigator.clipboard.read()

        for (const item of clipboardItems) {
          for (const type of item.types) {
            if (ACCEPTED_FILE_TYPES.includes(type) || type.startsWith('image/')) {
              try {
                const blob = await item.getType(type)
                const file = new File([blob], `pasted-${Date.now()}.${type.split('/')[1]}`, { type })
                addFileAttachment(file)
              } catch (err) {
                console.error('Failed to read clipboard item type:', err)
              }
            }
          }
        }
        return
      } catch (error) {
        console.error('Clipboard read failed on iOS:', error)
      }
    }

    const items = Array.from(clipboardData.items)

    const fileItems = items.filter((item) => item.kind === 'file')

    if (fileItems.length > 0) {
      event.preventDefault()
      for (const item of fileItems) {
        const file = item.getAsFile()
        if (file) {
          addFileAttachment(file)
        }
      }
    }
  }

  const handleDragOver = (event: React.DragEvent<HTMLTextAreaElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer?.types.includes('Files')) {
      setIsDragging(true)
    }
  }

  const handleDragLeave = (event: React.DragEvent<HTMLTextAreaElement>) => {
    event.preventDefault()
    event.stopPropagation()
    setIsDragging(false)
  }

  const handleDrop = async (event: React.DragEvent<HTMLTextAreaElement>) => {
    event.preventDefault()
    event.stopPropagation()
    setIsDragging(false)

    const files = event.dataTransfer?.files
    if (files) {
      for (const file of Array.from(files)) {
        addFileAttachment(file)
      }
    }
  }

  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    if (file) {
      addFileAttachment(file)
    }
    event.currentTarget.value = ''
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isBashMode && e.key === 'Escape') {
      e.preventDefault()
      if (prompt === '!' || prompt === '') {
        setIsBashMode(false)
        setPrompt('')
      }
      return
    }

    if (isMobile && e.key === 'Backspace' && !showMentionSuggestions && !e.nativeEvent.isComposing && attachedFiles.size > 0) {
      const target = e.currentTarget
      if (target.selectionStart === target.selectionEnd) {
        const deletion = deleteMentionTokenBefore(prompt, target.selectionStart, attachedFiles.keys())
        const removedKey = deletion.removedKey
        if (removedKey) {
          e.preventDefault()
          setPrompt(deletion.text)
          setAttachedFiles((previous) => {
            if (!previous.has(removedKey)) return previous
            const next = new Map(previous)
            next.delete(removedKey)
            return next
          })
          focusPromptAt(deletion.caret)
          return
        }
      }
    }

    const suggestionStep = isMobile ? -1 : 1

    if (showMentionSuggestions && mentionSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSelectedMentionIndex(prev => {
          const next = prev + suggestionStep
          return next >= 0 && next < mentionSuggestions.length ? next : prev
        })
        return
      }
      
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSelectedMentionIndex(prev => {
          const next = prev - suggestionStep
          return next >= 0 && next < mentionSuggestions.length ? next : prev
        })
        return
      }
      
      if (e.key === 'Enter') {
        e.preventDefault()
        const selectedMention = mentionSuggestions[selectedMentionIndex]
        if (selectedMention) {
          handleMentionSelect(selectedMention.value)
        }
        return
      }
      
      if (e.key === 'Escape') {
        e.preventDefault()
        setShowMentionSuggestions(false)
        setMentionQuery('')
        setMentionRange(null)
        return
      }
    }
    
    if (showSuggestions) {
      if (e.key === 'ArrowDown' && commandSuggestions.length > 0) {
        e.preventDefault()
        setSelectedCommandIndex(prev => (prev + suggestionStep + commandSuggestions.length) % commandSuggestions.length)
        return
      }
      
      if (e.key === 'ArrowUp' && commandSuggestions.length > 0) {
        e.preventDefault()
        setSelectedCommandIndex(prev => (prev - suggestionStep + commandSuggestions.length) % commandSuggestions.length)
        return
      }
      
      if (e.key === 'Enter') {
        e.preventDefault()
        const selectedCommand = commandSuggestions[selectedCommandIndex]
        if (selectedCommand) {
          handleCommandSelect(selectedCommand.value)
        }
        return
      }
      
      if (e.key === 'Escape') {
        e.preventDefault()
        setShowSuggestions(false)
        setSuggestionQuery('')
        setSelectedCommandIndex(0)
        return
      }
    }
    
    if (!showMentionSuggestions && !showSuggestions && !isBashMode && (prompt.trim() === '' || historyIndex !== null)) {
      const history = usePromptHistoryStore.getState().histories[sessionID]
      if (history && history.length > 0 && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault()
        if (e.key === 'ArrowUp') {
          const next = historyIndex === null ? history.length - 1 : Math.max(0, historyIndex - 1)
          if (historyIndex === null) setSavedPrompt(prompt)
          setPrompt(history[next])
          setHistoryIndex(next)
        } else if (historyIndex !== null) {
          const next = historyIndex + 1
          if (next >= history.length) {
            setPrompt(savedPrompt ?? '')
            setSavedPrompt(null)
            setHistoryIndex(null)
          } else {
            setPrompt(history[next])
            setHistoryIndex(next)
          }
        }
        return
      }
    }

    if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey || (!e.shiftKey && (isMobile || isExactCommandPrompt(prompt))))) {
      e.preventDefault()
      if (isMobile) {
        textareaRef.current?.blur()
      }
      handleSubmit()
    }
  }

  const handleInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = e.target.value

    if (historyIndex !== null) {
      setHistoryIndex(null)
      setSavedPrompt(null)
    }

    if (isDraft && value.startsWith('!') && !isBashMode) {
      showDraftHint()
      return
    }

    if (value === '!' && prompt === '') {
      setIsBashMode(true)
      setPrompt(value)
      return
    }
    
    if (isBashMode && value === '') {
      setIsBashMode(false)
    }
    
    setPrompt(value)

    if (isBashMode) {
      return
    }

    updateSuggestionTriggers(value, e.target.selectionStart)
  }

  const closeSuggestions = useCallback(() => {
    setShowSuggestions(false)
    setSuggestionQuery('')
    setShowMentionSuggestions(false)
    setMentionQuery('')
    setMentionRange(null)
  }, [])

  const resetPrompt = useCallback(() => {
    setPrompt('')
    setAttachedFiles(new Map())
    revokeBlobUrls(imageAttachments)
    setImageAttachments([])
    setPastedTexts([])
    closeSuggestions()
    setIsBashMode(false)
  }, [imageAttachments, closeSuggestions])

  const updateSuggestionTriggers = (value: string, cursorPosition: number) => {
    const mentionTrigger = detectMentionTrigger(value, cursorPosition)
    
    if (mentionTrigger) {
      if (showSuggestions) {
        setShowSuggestions(false)
        setSuggestionQuery('')
      }
      setMentionQuery(mentionTrigger.query)
      setMentionRange({ start: mentionTrigger.start, end: mentionTrigger.end })
      setShowMentionSuggestions(true)
      setSelectedMentionIndex(0)
      return
    }

    const commandMatch = value.slice(0, cursorPosition).match(COMMAND_TRIGGER_PATTERN)
    
    if (commandMatch) {
      setSuggestionQuery(commandMatch[2])
      setShowSuggestions(true)
      setSelectedCommandIndex(0)
    } else {
      setShowSuggestions(false)
      setSuggestionQuery('')
    }
    
    if (showMentionSuggestions) {
      setShowMentionSuggestions(false)
      setMentionQuery('')
      setMentionRange(null)
    }
  }

  const insertTriggerAtCursor = (trigger: '/' | '@') => {
    const selectionStart = textareaRef.current?.selectionStart ?? prompt.length
    const selectionEnd = textareaRef.current?.selectionEnd ?? prompt.length
    const before = prompt.slice(0, selectionStart)
    const separator = before && !/\s$/.test(before) ? ' ' : ''
    const nextPrompt = `${before}${separator}${trigger}${prompt.slice(selectionEnd)}`
    const cursorPosition = before.length + separator.length + 1

    setPrompt(nextPrompt)
    updateSuggestionTriggers(nextPrompt, cursorPosition)
    focusPromptAt(cursorPosition)
  }

  const removeActiveTrigger = () => {
    const cursorPosition = textareaRef.current?.selectionStart ?? prompt.length
    const commandTokenStart = prompt.slice(0, cursorPosition).search(/\/[a-zA-Z0-9_-]*$/)
    const tokenStart = showMentionSuggestions && mentionRange ? mentionRange.start : commandTokenStart
    const start = tokenStart >= 0 ? tokenStart : cursorPosition

    setPrompt(prompt.slice(0, start) + prompt.slice(cursorPosition))
    closeSuggestions()
    focusPromptAt(start)
  }

  const toggleBashMode = () => {
    closeSuggestions()
    if (isBashMode) {
      const nextPrompt = prompt.replace(/^!/, '')
      setIsBashMode(false)
      setPrompt(nextPrompt)
      focusPromptAt(nextPrompt.length)
      return
    }
    setIsBashMode(true)
    setPrompt('!')
    focusPromptAt(1)
  }

  const isBashKeyEnabled = isBashMode || (prompt === '' && imageAttachments.length === 0)

  const handleKeybarKey = (key: KeybarKey) => {
    if (isDraft && key === 'bash') {
      showDraftHint()
      return
    }
    if (key === 'bash') {
      if (isBashKeyEnabled) toggleBashMode()
      return
    }
    if (isBashMode) return
    const isActive = key === 'command' ? showSuggestions : showMentionSuggestions
    if (isActive) {
      removeActiveTrigger()
      return
    }
    insertTriggerAtCursor(key === 'command' ? '/' : '@')
  }

  const keybarTouch = useTouchTapSelect(handleKeybarKey)

  const clearPromptBlurTimer = useCallback(() => {
    if (promptBlurTimerRef.current) clearTimeout(promptBlurTimerRef.current)
    promptBlurTimerRef.current = null
  }, [])

  useEffect(() => clearPromptBlurTimer, [clearPromptBlurTimer])

  const handlePromptFocus = () => {
    clearPromptBlurTimer()
    setIsPromptFocused(true)
    onFocusChange?.(true)
  }

  const handlePromptBlur = () => {
    clearPromptBlurTimer()
    promptBlurTimerRef.current = setTimeout(() => {
      setIsPromptFocused(false)
      onFocusChange?.(false)
    }, KEYBAR_HIDE_DELAY_MS)
  }

  const { data: providersData } = useProviders(directory)

  const modelSelectionSession = useMemo(
    () => (sessionID
      ? { id: sessionID, agent: sessionAgent.sessionAgentId, model: sessionAgent.modelRef }
      : undefined),
    [sessionID, sessionAgent.sessionAgentId, sessionAgent.modelRef],
  )

  const { model, modelString, modelRef, favoriteModels, setModel, setActiveAgent, isModelReady } = useModelSelection(directory, modelSelectionSession)

  const ensureDraftSession = useCallback(async (): Promise<SessionInfo | null> => {
    if (!newSession) return null
    if (!draftSessionRef.current) {
      const creation = createDraftSession.mutateAsync({
        directory: newSession.directory,
        agent: currentMode,
        model: modelString ?? undefined,
      })
      draftSessionRef.current = creation
      void creation.catch(() => {
        if (draftSessionRef.current === creation) draftSessionRef.current = null
        draftHintShownRef.current = false
      })
    }
    return draftSessionRef.current
  }, [createDraftSession, currentMode, modelString, newSession])

  useEffect(() => {
    setActiveAgent({
      id: currentMode,
      model: agents.find((agent) => agent.id === currentMode)?.model,
    })
  }, [agents, currentMode, setActiveAgent])

  const currentModel = modelString || ''
  const displayModelName = useMemo(() => {
    if (!model) {
      return currentModel
    }

    const info = findModelInfo(providersData?.models ?? [], model)

    return info?.name || model.modelID || currentModel
  }, [currentModel, model, providersData])
  const { setShowDialog, hasForSession: hasPermissionsForSession, current: currentPermission, respond: respondToPermission } = usePermissions()
  const hasPendingPermissionForSession = hasPermissionsForSession(sessionID)
  const { hasVariants, availableVariants, currentVariant, setVariant, clearVariant, cycleVariant } = useVariants(directory, modelSelectionSession)
  const isCompacting = useSessionStatusForSession(sessionID).type === 'compact'
  const handleCompact = useCallback(() => commandActions.compact(''), [commandActions])

  const handleAgentChange = useCallback((agentId: string) => {
    setLocalMode(agentId)
    setStoredAgent(sessionID, agentId)
  }, [sessionID, setStoredAgent])

  const handleCycleVariant = useCallback(() => {
    if (!hasVariants) {
      showToast.info('The selected model has no variants')
      return
    }
    cycleVariant()
  }, [hasVariants, cycleVariant])

  const handleCycleFavoriteModel = useCallback(() => {
    const next = getNextFavoriteModel(favoriteModels, model)
    if (!next) {
      showToast.info('No favorite models')
      return
    }
    if (model && isSameModelSelection(model, next)) {
      return
    }
    setModel(next)
  }, [favoriteModels, model, setModel])

  const handleCycleAgent = useCallback(() => {
    const next = getNextPrimaryAgentId(agents, currentMode)
    if (!next) {
      showToast.info('No primary agents available')
      return
    }
    handleAgentChange(next)
  }, [agents, currentMode, handleAgentChange])

  useImperativeHandle(ref, () => ({
    setPromptValue: (value: string) => {
      setPrompt(value)
      textareaRef.current?.focus()
    },
    clearPrompt: () => {
      resetPrompt()
      textareaRef.current?.focus()
    },
    triggerFileUpload: openFilePicker,
    openModelPicker: () => {
      setIsModelPickerOpen(true)
    },
    cycleAgent: handleCycleAgent,
    cycleVariant: handleCycleVariant,
    cycleFavoriteModel: handleCycleFavoriteModel,
  }), [resetPrompt, openFilePicker, handleCycleAgent, handleCycleVariant, handleCycleFavoriteModel])

  const commandActionsWithPrompt = useMemo<CommandActions>(
    () => ({
      ...commandActions,
      cycleAgent: handleCycleAgent,
      cycleVariant: handleCycleVariant,
    }),
    [commandActions, handleCycleAgent, handleCycleVariant],
  )

  const { executeCommand } = useCommandHandler({
    sessionID,
    directory,
    model: modelRef ?? undefined,
    currentAgent: currentMode,
    actions: commandActionsWithPrompt,
  })
  const isCommandListOpen = showSuggestions && commandSuggestions.length > 0
  const isMentionListOpen = showMentionSuggestions && mentionSuggestions.length > 0
  const isSuggestionListOpen = isCommandListOpen || isMentionListOpen

  useEffect(() => {
    onSuggestionsOpenChange?.(isSuggestionListOpen)
  }, [isSuggestionListOpen, onSuggestionsOpenChange])

  const composerMode: ComposerMode | null = isBashMode
    ? 'bash'
    : isMentionListOpen
      ? 'mention'
      : (isCommandListOpen || isExactCommandPrompt(prompt))
        ? 'command'
        : null
  const composerModeStyle = composerMode ? COMPOSER_MODE_STYLES[composerMode] : null
  const showStopButton = isSessionActive
  const goalUnsupported = goalRead?.supported === false
  const hasOpenGoal = goalRead?.supported === true && isGoalOpen(goalRead.goal)
  const goalButtonLabel = isDraft
    ? DRAFT_TRIGGER_HINT
    : goalUnsupported
      ? "This server's OpenCode has no goals"
      : hasOpenGoal
        ? 'A goal is already active for this session'
        : isGoalArmed
          ? 'Goal mode armed: the next message becomes the objective'
          : 'Goal mode: the next message becomes the objective'
  const isGoalModeDisabled = isDraft || goalUnsupported || hasOpenGoal || isBashMode || goalCommand.isPending
  const toggleGoalArmed = () => setIsGoalArmed((value) => !value)

  const sendVoiceTurn = useCallback(
    async (text: string, options: { busy: boolean }): Promise<void> => {
      const draftSession = await ensureDraftSession()
      const targetSessionID = draftSession?.id ?? sessionID
      await sendPrompt.mutateAsync({
        sessionID: targetSessionID,
        text,
        model: modelRef ?? undefined,
        agent: currentMode,
        delivery: options.busy ? 'queue' : undefined,
      })
      setStoredAgent(targetSessionID, currentMode)
      notifyDraftCreated(draftSession)
    },
    [currentMode, ensureDraftSession, modelRef, notifyDraftCreated, sendPrompt, sessionID, setStoredAgent],
  )

  const handleVoiceEditInTextBox = useCallback((text: string) => {
    const dictated = text.trim()
    if (!dictated) return
    const current = promptRef.current
    const next = current.trim() ? `${current} ${dictated}` : dictated
    setPrompt(next)
    focusPromptAt(next.length)
  }, [focusPromptAt])

  const handleVoiceActiveChange = useCallback((active: boolean) => {
    setIsVoiceActive(active)
    onVoiceConversationActiveChange?.(active)
  }, [onVoiceConversationActiveChange])

  const handleViewApproval = useCallback(() => {
    setShowDialog(true)
  }, [setShowDialog])

  const applyDictationGesture = useCallback((event: DictationGestureEvent) => {
    const result = dictationGesture(dictationGestureRef.current, event)
    dictationGestureRef.current = result.state
    setDictationPhase(result.state.phase)
    return result.action
  }, [])

  const insertDictatedText = useCallback((text: string) => {
    const dictated = text.trim()
    if (!dictated) return
    const current = promptRef.current
    const next = current.trim() ? `${current} ${dictated}` : dictated
    setPrompt(next)
    focusPromptAt(next.length)
  }, [focusPromptAt])

  const sendDictatedText = useCallback((text: string) => {
    const dictated = text.trim()
    if (!dictated) return
    void sendVoiceTurn(dictated, { busy: isStreamingResponse }).catch(() => insertDictatedText(dictated))
  }, [insertDictatedText, isStreamingResponse, sendVoiceTurn])

  const completeDictation = useCallback((mode: 'send' | 'insert') => {
    applyDictationGesture({ type: 'stop' })
    void finishDictation().then((text) => {
      if (mode === 'send') sendDictatedText(text)
      else insertDictatedText(text)
    }).catch(() => undefined)
  }, [applyDictationGesture, finishDictation, insertDictatedText, sendDictatedText])

  const cancelDictation = useCallback(() => {
    applyDictationGesture({ type: 'cancel' })
    abortDictation()
  }, [applyDictationGesture, abortDictation])

  const handleDictationPointerDown = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    if (isDictationProcessing || isDictationStarting) return
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const action = applyDictationGesture({ type: 'press', x: event.clientX, y: event.clientY, at: Date.now() })
    if (action === 'start') void startDictation()
  }, [applyDictationGesture, isDictationProcessing, isDictationStarting, startDictation])

  const handleDictationPointerMove = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const action = applyDictationGesture({ type: 'move', x: event.clientX, y: event.clientY })
    if (action === 'cancel') abortDictation()
  }, [applyDictationGesture, abortDictation])

  const handleDictationPointerUp = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const result = dictationGesture(dictationGestureRef.current, {
      type: 'release',
      x: event.clientX,
      y: event.clientY,
      at: Date.now(),
    })
    if (
      result.action === 'send' &&
      (isDictationStarting || !isDictationRecording || Date.now() - dictationRecordingStartedAtRef.current < MIN_HOLD_RECORDING_MS)
    ) {
      applyDictationGesture({ type: 'lock' })
      return
    }
    dictationGestureRef.current = result.state
    setDictationPhase(result.state.phase)
    if (result.action === 'send') completeDictation('send')
    else if (result.action === 'cancel') abortDictation()
  }, [applyDictationGesture, completeDictation, abortDictation, isDictationRecording, isDictationStarting])

  const handleDictationPointerCancel = useCallback(() => {
    applyDictationGesture({ type: 'cancel' })
    abortDictation()
  }, [applyDictationGesture, abortDictation])

  const dictationLocked = isMobile && dictationPhase === 'locked'

  const hasPromptContent = prompt.trim().length > 0 || imageAttachments.length > 0 || pastedTexts.length > 0
  const hasComposerContent = hasPromptContent || attachedFiles.size > 0
  const primaryAgents = useMemo(() => getPrimaryAgents(agents), [agents])
  const composerAgent = primaryAgents.find((agent) => agent.id.toLowerCase() === currentMode.toLowerCase())
    ?? agents.find((agent) => agent.id.toLowerCase() === currentMode.toLowerCase())
  const composerAgentLabel = composerAgent ? capitalize(composerAgent.name) : currentMode
  const composerAgentStyle = getAgentStyleVars(currentMode, composerAgent?.color)
  const parsedModel = modelString ? parseOpenCodeModelRef(modelString) : undefined
  const composerModelName = displayModelName || parsedModel?.id || modelString || 'Select model'
  const composerModelRef = modelRef ? formatOpenCodeModelRef(modelRef) : undefined
  const composerExpanded = isPromptFocused
    || hasComposerContent
    || hasPendingPermissionForSession
    || isModelPickerOpen
    || isAgentPickerOpen
    || isDraft
  const showVoiceMic = sttAvailability.isEnabled && sttAvailability.isSupported && !hasPendingPermissionForSession
  const showMobileKeys = isMobile && isPromptFocused && !hasPendingPermissionForSession
  const phoneRequestDock = isMobile && currentPermission?.sessionID === sessionID ? currentPermission : null

  const resyncMobileCaret = useCallback(() => {
    const textarea = textareaRef.current
    if (!textarea || document.activeElement !== textarea) return
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    textarea.setSelectionRange(start, end)
    const { scrollTop } = textarea
    textarea.scrollTop = scrollTop
  }, [])

  useEffect(() => {
    if (!isMobile || !isPromptFocused) return undefined
    const frame = requestAnimationFrame(resyncMobileCaret)
    return () => cancelAnimationFrame(frame)
  }, [isMobile, isPromptFocused, composerExpanded, resyncMobileCaret])

  useEffect(() => {
    if (!isMobile || !isPromptFocused) return undefined
    const viewport = window.visualViewport
    if (!viewport) return undefined
    viewport.addEventListener('resize', resyncMobileCaret)
    return () => viewport.removeEventListener('resize', resyncMobileCaret)
  }, [isMobile, isPromptFocused, resyncMobileCaret])

  useEffect(() => {
    if (!isMobile || !isModelPickerOpen) return undefined
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      setIsModelPickerOpen(false)
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isMobile, isModelPickerOpen])

  const renderImageAttachments = () => {
    if (imageAttachments.length === 0) return null
    return (
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 px-1">
        {imageAttachments.map((attachment) => {
          const isImage = attachment.mime.startsWith('image/') && Boolean(attachment.dataUrl)
          return (
            <div
              key={attachment.id}
              title={attachment.filename}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/80 px-1.5 py-0.5 text-xs text-muted-foreground"
            >
              <Paperclip className="h-3 w-3 shrink-0" aria-hidden="true" />
              {isImage ? (
                <>
                  <img
                    src={attachment.dataUrl}
                    alt=""
                    className="h-5 w-5 shrink-0 rounded-sm object-cover"
                  />
                  <span className="sr-only">{attachment.filename}</span>
                </>
              ) : (
                <span className="max-w-[100px] truncate">{attachment.filename}</span>
              )}
              <button
                type="button"
                aria-label={`Remove ${attachment.filename}`}
                onClick={() => removeImageAttachment(attachment.id)}
                className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-muted-foreground/20 hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )
        })}
      </div>
    )
  }

  const renderVoiceMic = () => (
    <button
      type="button"
      aria-label="Start voice conversation"
      title="Start voice conversation"
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        textareaRef.current?.blur()
        voiceRef.current?.start()
      }}
      className={isMobile
        ? 'min-h-11 min-w-11 px-0 rounded-lg transition-all duration-150 flex items-center justify-center border bg-muted hover:bg-muted-foreground/20 text-muted-foreground hover:text-foreground border-border active:bg-muted-foreground/30 active:scale-95'
        : 'size-10 shrink-0 rounded-lg transition-all duration-200 active:scale-95 hover:scale-105 shadow-md border flex items-center justify-center bg-muted hover:bg-muted-foreground/20 text-muted-foreground hover:text-foreground border-border'}
    >
      <Mic className={isMobile ? 'w-6 h-6' : 'w-5 h-5'} />
    </button>
  )

  const renderDictationMic = () => (
    <button
      type="button"
      aria-label="Start dictation"
      title="Hold to send, tap to lock"
      aria-busy={isDictationProcessing}
      disabled={isDictationProcessing}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={handleDictationPointerDown}
      onPointerMove={handleDictationPointerMove}
      onPointerUp={handleDictationPointerUp}
      onPointerCancel={handleDictationPointerCancel}
      className="flex min-h-11 min-w-11 touch-none select-none items-center justify-center rounded-lg border border-border bg-muted px-0 text-muted-foreground transition-all duration-150 active:scale-95 active:bg-muted-foreground/30 disabled:opacity-60"
    >
      {isDictationProcessing ? <Loader2 className="h-6 w-6 animate-spin" /> : <Mic className="h-6 w-6" />}
    </button>
  )

  const renderMobileKeys = () => (
    <div role="toolbar" aria-label="Insert" className="flex flex-nowrap items-center gap-1.5 min-w-0">
      {KEYBAR_KEYS.map((key) => {
        const isActive = key.id === 'command'
          ? showSuggestions
          : key.id === 'mention'
            ? showMentionSuggestions
            : isBashMode
        const isDraftLocked = isDraft && key.id === 'bash'
        const isDisabled = isDraftLocked ? false : key.id === 'bash' ? !isBashKeyEnabled : isBashMode
        return (
          <button
            key={key.id}
            type="button"
            aria-pressed={isActive}
            aria-label={`${key.label} ${key.symbol}`}
            title={isDraftLocked ? DRAFT_TRIGGER_HINT : undefined}
            disabled={isDisabled}
            onMouseDown={(e) => e.preventDefault()}
            onTouchStart={keybarTouch.onTouchStart}
            onTouchMove={keybarTouch.onTouchMove}
            onTouchEnd={(e) => keybarTouch.onTouchEnd(e, key.id)}
            onClick={() => keybarTouch.onClick(key.id)}
            className={`flex items-center gap-1 min-w-0 rounded-lg border font-mono text-base font-bold transition-colors disabled:opacity-30 min-h-9 px-2 ${
              isActive ? COMPOSER_MODE_STYLES[key.id].key : 'bg-muted border-border text-foreground active:bg-muted-foreground/20'
            }`}
          >
            {key.symbol}
            <span className="truncate font-sans text-2xs font-medium opacity-80">{key.label}</span>
          </button>
        )
      })}
    </div>
  )

  

  

  

  useEffect(() => {
    onPromptChange?.(prompt.trim().length > 0)
  }, [prompt, onPromptChange])

  useEffect(() => {
    setLocalMode(null)
    setIsGoalArmed(false)
  }, [sessionID])

  

  

  const sessionActivityAnnouncement = isSessionActive
    ? 'Session working'
    : hasBackgroundActivity
      ? 'Background tasks running'
      : ''

  const phoneSteering = isMobile && isStreamingResponse
  const steerPressEnabled = phoneSteering && !hasPendingPermissionForSession
  const showPhoneDelivery = steerPressEnabled && hasPromptContent
  const showPhoneStop = showStopButton && !hasPromptContent
  const submitActionLabel = hasPendingPermissionForSession ? 'View' : phoneSteering ? 'Send' : isStreamingResponse ? 'Queue' : 'Send'
  const submitActionTitle = hasPendingPermissionForSession ? 'View pending permission' : phoneSteering ? 'Send' : isStreamingResponse ? 'Queue message' : 'Send'

  const renderSuggestions = (placement: PromptSuggestionsPlacement) => (
    <>
      <PromptSuggestions
        isOpen={showSuggestions}
        items={commandSuggestions}
        selectedIndex={selectedCommandIndex}
        placement={placement}
        onSelect={handleCommandSelect}
        onSwipeRight={handleCommandSwipe}
        onClose={() => {
          setShowSuggestions(false)
          setSuggestionQuery('')
        }}
      />

      <PromptSuggestions
        isOpen={showMentionSuggestions}
        items={mentionSuggestions}
        selectedIndex={selectedMentionIndex}
        placement={placement}
        onSelect={handleMentionSelect}
        onClose={() => {
          setShowMentionSuggestions(false)
          setMentionQuery('')
          setMentionRange(null)
        }}
      />
    </>
  )

return (
    <div className={`relative isolate rounded-t-xl md:rounded-xl p-2 pb-7 md:p-3 md:mb-3 w-full ${hasPendingPermissionForSession ? 'ring-1 ring-highlight/30' : composerModeStyle?.frame ?? ''}`}>
      <div role="status" aria-live="polite" className="sr-only">
        {sessionActivityAnnouncement}
      </div>
      {composerModeStyle && (
        <span
          data-testid="composer-mode-badge"
          className={`absolute -top-2.5 left-3 z-10 px-1.5 py-0.5 rounded text-2xs font-bold tracking-widest pointer-events-none ${composerModeStyle.badge}`}
        >
          {composerModeStyle.label}
        </span>
      )}
      <VoiceConversation
        ref={voiceRef}
        sessionID={sessionID}
        serverId={serverId}
        sessionExists={!isDraft}
        hasPendingApproval={hasPendingPermissionForSession}
        sendTurn={sendVoiceTurn}
        interrupt={interruptTurn}
        onEditInTextBox={handleVoiceEditInTextBox}
        onViewApproval={handleViewApproval}
        onActiveChange={handleVoiceActiveChange}
        voiceConversation={voiceConversation}
        presentation={isMobile ? 'orb' : 'bar'}
      />

      {(!isVoiceActive || isMobile) && (
        isMobile ? (
          <>
          {pastedTexts.length > 0 && (
            <PastedTextCards pastedTexts={pastedTexts} onRemove={removePastedText} />
          )}
          <div
            data-testid="composer-input-row"
            data-composer-state={composerExpanded ? 'expanded' : 'collapsed'}
            className="relative w-full rounded-2xl border border-border bg-card p-2"
          >
            {phoneRequestDock && (
              <div className="mb-2">
                <ComposerRequestDock permission={phoneRequestDock} onRespond={respondToPermission} />
              </div>
            )}
            {isModelPickerOpen && (
              <div className="mb-2">
                <ComposerModelPanel
                  directory={directory}
                  session={modelSelectionSession}
                  active
                  onSelect={() => {
                    setIsModelPickerOpen(false)
                    textareaRef.current?.focus()
                  }}
                  onBack={() => setIsModelPickerOpen(false)}
                  availableVariants={availableVariants}
                  currentVariant={currentVariant}
                  onSelectVariant={(variant) => (variant === undefined ? clearVariant() : setVariant(variant))}
                />
              </div>
            )}
            {isSuggestionListOpen && !phoneRequestDock && (
              <div className="mb-2">
                {renderSuggestions('inline-up')}
              </div>
            )}
            {dictationLocked && (
              <DictationScopeBar
                onCancel={cancelDictation}
                onStop={() => completeDictation('insert')}
                onSend={() => completeDictation('send')}
              />
            )}
            <div className={dictationLocked ? 'hidden' : composerExpanded ? 'flex flex-wrap items-center gap-2' : 'flex flex-nowrap items-center gap-2'}>
              <ComposerActivityBar sessionID={sessionID} />
              <div
                className={composerExpanded
                  ? 'order-2 flex shrink-0'
                  : 'order-1 flex shrink-0'}
              >
                <ComposerPlusMenu
                  goalArmed={isGoalArmed}
                  goalDisabled={isGoalModeDisabled}
                  showGoal={!goalUnsupported}
                  onToggleGoal={toggleGoalArmed}
                  onFiles={(files) => files.forEach(addFileAttachment)}
                  acceptedFileTypes={ACCEPTED_FILE_TYPES.join(',')}
                  onOpenChange={(open) => {
                    if (open) setIsModelPickerOpen(false)
                  }}
                />
              </div>
              <textarea
                ref={textareaRef}
                data-prompt-input
                value={prompt}
                onChange={handleInput}
                onFocus={handlePromptFocus}
                onBlur={handlePromptBlur}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                placeholder={
                  isBashMode
                    ? "Enter bash command..."
                    : "Send a message..."
                }
                className={`min-w-0 min-h-11 max-h-36 resize-none bg-transparent px-2 py-2 text-[16px] leading-6 text-foreground placeholder-muted-foreground focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed [field-sizing:content] ${
                  composerExpanded ? 'order-1 basis-full' : 'order-2 flex-1'
                } ${
                  isBashMode
                    ? 'border-warning/50 bg-warning/5 focus:bg-warning/10'
                    : isDragging ? 'border-info/50 border-dashed bg-info/5' : ''
                } ${phoneRequestDock ? 'hidden' : ''}`}
                rows={1}
              />
              {composerExpanded && primaryAgents.length > 1 && (
                <Popover
                  open={isAgentPickerOpen}
                  onOpenChange={(open) => {
                    if (open) setIsModelPickerOpen(false)
                    setIsAgentPickerOpen(open)
                  }}
                >
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      aria-label={`Change agent: ${composerAgentLabel}`}
                      title={`Change agent: ${composerAgentLabel}`}
                      className="order-3 inline-flex min-h-11 max-w-[35%] shrink-0 items-center gap-2 rounded-lg border border-border bg-muted px-2 text-xs font-medium text-foreground"
                    >
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: composerAgentStyle['--agent-color'] }}
                      />
                      <span className="truncate">{composerAgentLabel}</span>
                    </button>
                  </PopoverTrigger>
                  <PopoverContent side="top" align="start" collisionPadding={8} className="w-64 max-w-[calc(100vw-1rem)] p-1">
                    <AgentPickerList
                      agents={primaryAgents}
                      currentAgent={currentMode}
                      onSelect={(agentId) => {
                        handleAgentChange(agentId)
                        setIsAgentPickerOpen(false)
                        textareaRef.current?.focus()
                      }}
                      mobile
                    />
                  </PopoverContent>
                </Popover>
              )}
              {composerExpanded && (
                <button
                  type="button"
                  aria-label={`Change model: ${composerModelName}`}
                  title={composerModelRef ?? composerModelName}
                  onClick={() => setIsModelPickerOpen((open) => !open)}
                  className="order-4 inline-flex min-h-11 min-w-0 flex-1 items-center gap-1 rounded-lg border border-border bg-muted px-2 text-xs font-medium text-foreground"
                >
                  <span className="truncate">{composerModelName}</span>
                  {currentVariant ? (
                    <span className="shrink-0 text-muted-foreground">· {currentVariant}</span>
                  ) : null}
                </button>
              )}
              <div
                className={composerExpanded
                  ? 'order-5 ml-auto flex shrink-0 items-center gap-2'
                  : 'order-3 flex shrink-0 items-center gap-2'}
              >
                {showVoiceMic && !isVoiceActive && !hasPromptContent && (
                  <div className="flex items-center">
                    {renderDictationMic()}
                  </div>
                )}
                {showPhoneDelivery && (
                  <Popover open={isDeliveryMenuOpen} onOpenChange={setIsDeliveryMenuOpen}>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        aria-label="Delivery options"
                        title="Delivery options"
                        className="min-h-11 min-w-11 flex flex-shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground active:bg-muted-foreground/20"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                    </PopoverTrigger>
                    <PopoverContent side="top" align="end" collisionPadding={8} className="w-48 p-1">
                      <div role="menu" aria-label="Delivery" onKeyDown={handleMenuKeyDown}>
                        <SessionMenuItem
                          role="menuitem"
                          onSelect={() => {
                            setIsDeliveryMenuOpen(false)
                            void handleSubmit('steer')
                          }}
                          className={rowClassName(true)}
                        >
                          Steer now
                        </SessionMenuItem>
                        <SessionMenuItem
                          role="menuitem"
                          onSelect={() => {
                            setIsDeliveryMenuOpen(false)
                            void handleSubmit('queue')
                          }}
                          className={rowClassName(true)}
                        >
                          Queue for later
                        </SessionMenuItem>
                      </div>
                    </PopoverContent>
                  </Popover>
                )}
                {hasPromptContent && !phoneRequestDock && (
                  <button
                    data-submit-prompt
                    onClick={hasPendingPermissionForSession ? () => setShowDialog(true) : steerPressEnabled ? handleDeliverySend : () => handleSubmit()}
                    onPointerDown={steerPressEnabled ? startDeliveryLongPress : undefined}
                    onPointerUp={steerPressEnabled ? clearDeliveryLongPress : undefined}
                    onPointerLeave={steerPressEnabled ? clearDeliveryLongPress : undefined}
                    onPointerCancel={steerPressEnabled ? clearDeliveryLongPress : undefined}
                    disabled={hasPendingPermissionForSession ? false : (!isModelReady || !hasPromptContent || (isPromptSubmitPending && !isStreamingResponse))}
                    className={`px-4 h-9 rounded-lg text-sm font-medium transition-colors dark:border flex-shrink-0 min-w-[52px] flex items-center justify-center ${
                      hasPendingPermissionForSession
                        ? 'bg-highlight hover:bg-highlight/90 border-highlight text-highlight-foreground ring-highlight/20'
                        : 'bg-primary hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground disabled:cursor-not-allowed text-primary-foreground border-border/30'
                    }`}
                    title={submitActionTitle}
                  >
                    <span className="whitespace-nowrap">{submitActionLabel}</span>
                  </button>
                )}
                {showPhoneStop && (
                  <button
                    onClick={handleStop}
                    className="min-h-11 min-w-11 flex flex-shrink-0 items-center justify-center p-1.5 px-5 rounded-lg transition-all duration-200 active:scale-95 hover:scale-105 bg-destructive hover:bg-destructive/90 text-destructive-foreground border border-destructive/60 hover:border-destructive shadow-md shadow-destructive/30 hover:shadow-destructive/40 ring-1 ring-destructive/20 hover:ring-destructive/30"
                    title="Stop"
                  >
                    <SquareFill className="w-4 h-4" />
                  </button>
                )}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPTED_FILE_TYPES.join(',')}
                className="hidden"
                onChange={handleFileInputChange}
              />
            </div>

            {renderImageAttachments()}
          </div>

          {showMobileKeys && (
            <div data-testid="composer-keys-row" className="mt-2 flex px-2">
              {renderMobileKeys()}
            </div>
          )}
          </>
        ) : (
        <>
      <div data-testid="composer-input-row" className="relative flex items-end gap-1.5 md:gap-2">
        <ComposerActivityBar sessionID={sessionID} />
        <SessionConfigMenu
          sessionID={sessionLookupID ?? ''}
          hasSession={!isDraft}
          directory={directory}
          currentAgent={currentMode}
          isBashMode={isBashMode}
          onAgentChange={handleAgentChange}
          modelName={displayModelName}
          modelSelectionSession={modelSelectionSession}
          modelPickerOpen={isModelPickerOpen}
          onModelPickerOpenChange={setIsModelPickerOpen}
          isCompacting={isCompacting}
          onCompact={handleCompact}
          goalArmed={isGoalArmed}
          goalDisabled={isGoalModeDisabled}
          goalLabel={goalButtonLabel}
          onToggleGoal={toggleGoalArmed}
          onAttachFile={openFilePicker}
        />
        <textarea
          ref={textareaRef}
          data-prompt-input
          value={prompt}
          onChange={handleInput}
          onFocus={handlePromptFocus}
          onBlur={handlePromptBlur}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={
            isBashMode
              ? "Enter bash command..."
              : "Send a message..."
          }
          className={`flex-1 min-w-0 bg-muted/50 pl-2 md:pl-3 pr-3 py-2.5 md:py-2 text-[16px] text-foreground placeholder-muted-foreground focus:outline-none focus:bg-muted/70 resize-none min-h-11 md:min-h-[40px] max-h-[120px] disabled:opacity-50 disabled:cursor-not-allowed md:text-sm rounded-lg [field-sizing:content] ${
            isBashMode
              ? 'border-warning/50 bg-warning/5 focus:bg-warning/10'
              : isDragging ? 'border-info/50 border-dashed bg-info/5' : ''
          }`}
          rows={1}
        />
        {(hasPendingPermissionForSession || hasPromptContent) && (
          <button
            data-submit-prompt
            onClick={hasPendingPermissionForSession ? () => setShowDialog(true) : () => handleSubmit()}
            disabled={hasPendingPermissionForSession ? false : (!isModelReady || !hasPromptContent || (isPromptSubmitPending && !isStreamingResponse))}
            className={`px-4 md:px-5 h-9 md:h-auto md:py-2 rounded-lg text-sm font-medium transition-colors dark:border flex-shrink-0 min-w-[52px] flex items-center justify-center ${
              hasPendingPermissionForSession
                ? 'bg-highlight hover:bg-highlight/90 border-highlight text-highlight-foreground ring-highlight/20'
                : 'bg-primary hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground disabled:cursor-not-allowed text-primary-foreground border-border/30'
            }`}
            title={hasPendingPermissionForSession ? 'View pending permission' : (isStreamingResponse ? 'Queue message' : 'Send')}
          >
            <span className="whitespace-nowrap">{hasPendingPermissionForSession ? 'View' : (isStreamingResponse ? 'Queue' : 'Send')}</span>
          </button>
        )}
{showStopButton && (
          <button
            onClick={handleStop}
            className="min-h-11 min-w-11 md:min-h-0 md:min-w-0 flex flex-shrink-0 items-center justify-center p-1.5 px-5 md:p-2 md:px-6 rounded-lg transition-all duration-200 active:scale-95 hover:scale-105 bg-destructive hover:bg-destructive/90 text-destructive-foreground border border-destructive/60 hover:border-destructive shadow-md shadow-destructive/30 hover:shadow-destructive/40 ring-1 ring-destructive/20 hover:ring-destructive/30"
            title="Stop"
          >
            <SquareFill className="w-4 h-4 md:w-5 md:h-5" />
          </button>
)}
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_FILE_TYPES.join(',')}
          className="hidden"
          onChange={handleFileInputChange}
        />
        {showVoiceMic && !hasPromptContent && renderVoiceMic()}
        {trailingAction !== undefined && (
          <div
            data-testid="composer-trailing-slot"
            className="flex h-11 w-11 shrink-0 items-center justify-center md:h-10 md:w-10 @min-[86rem]/composer:absolute @min-[86rem]/composer:bottom-0 @min-[86rem]/composer:left-full @min-[86rem]/composer:ml-4 @min-[86rem]/composer:h-10 @min-[86rem]/composer:w-10"
          >
            {trailingAction}
          </div>
        )}
      </div>

      {renderImageAttachments()}

      {showMobileKeys && (
        <div data-testid="composer-keys-row" className="mt-1.5 flex">
          {renderMobileKeys()}
        </div>
      )}
        </>
        )
      )}

      {!isVoiceActive && !isMobile && renderSuggestions('overlay')}
    </div>
  )
}))
