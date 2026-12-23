import { createEngine } from './engine.mjs'
import { artifact } from '../src/exchange.mjs'
const engine=createEngine()
self.addEventListener('message',event=>{
  const {seq,request}=event.data
  try {
    if (request.download) {
      self.postMessage({seq,kind:request.download,download:artifact(engine.link(),request.download)})
      return
    }
    const result=engine.run(request)
    self.postMessage({seq,result})
  } catch(error) {
    self.postMessage({seq,error:String(error.message)})
  }
})
