import {createContext,useContext} from 'react'
import type {Member} from '../shared/access.ts'

export const Membership=createContext<Member|null>(null)
export function useMember(){
  const value=useContext(Membership)
  if(!value) throw Error('Sesi tidak tersedia')
  return value
}
