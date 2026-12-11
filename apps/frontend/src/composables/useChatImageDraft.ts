import { onUnmounted, ref } from 'vue'
import { validateChatImage } from '../services/chatImages'

/**
 * Holds the image a user is about to send: selection (picker, paste or drop),
 * local preview and client-side validation.
 */
export function useChatImageDraft() {
  const pendingImage = ref<File | null>(null)
  const previewUrl = ref<string | null>(null)
  const imageError = ref('')

  const revokePreview = () => {
    if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = null
  }

  const clearImage = () => {
    revokePreview()
    pendingImage.value = null
  }

  const selectImage = (file: File | null | undefined): boolean => {
    imageError.value = ''
    if (!file) return false
    const error = validateChatImage(file)
    if (error) {
      imageError.value = error
      return false
    }
    revokePreview()
    pendingImage.value = file
    previewUrl.value = URL.createObjectURL(file)
    return true
  }

  const onFileInputChange = (event: Event) => {
    const input = event.target as HTMLInputElement
    selectImage(input.files?.[0])
    // Reset so selecting the same file again still triggers a change event.
    input.value = ''
  }

  const firstImageFrom = (items: DataTransferItemList | undefined | null): File | null => {
    if (!items) return null
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) return item.getAsFile()
    }
    return null
  }

  const onPaste = (event: ClipboardEvent) => {
    const file = firstImageFrom(event.clipboardData?.items)
    if (file) {
      event.preventDefault()
      selectImage(file)
    }
  }

  const onDrop = (event: DragEvent) => {
    const file = firstImageFrom(event.dataTransfer?.items)
    if (file) selectImage(file)
  }

  onUnmounted(revokePreview)

  return {
    pendingImage,
    previewUrl,
    imageError,
    selectImage,
    clearImage,
    onFileInputChange,
    onPaste,
    onDrop
  }
}
