import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

const resources = {
  en: {
    translation: {
      appName: 'GramRakshak',
    },
  },
  mr: {
    translation: {
      appName: 'ग्रामरक्षक',
    },
  },
}

export const initI18n = () => {
  if (i18n.isInitialized) return i18n

  i18n.use(initReactI18next).init({
    resources,
    lng: 'en',
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
  })

  return i18n
}

export default i18n
