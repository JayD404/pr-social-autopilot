export const notificationEvents = ['server', 'account', 'resource', 'recovery'] as const

export type NotificationSettings = {
  telegram: boolean
  push: boolean
  quietStart: string
  quietEnd: string
  events: string[]
}
