// A finger for the simulated iPhone: a mouse on the Simulator's window, which the phone gets as real touches.
//   touch   prints the size of that window
//   touch x y           tap        touch x1 y1 x2 y2 [steps]   drag; points from the top left corner of the window
import Cocoa
let a = CommandLine.arguments.dropFirst().compactMap { Double($0) }
func window() -> CGRect? {
  let l = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
  for w in l where (w["kCGWindowOwnerName"] as? String) == "Simulator" {
    if let b = w["kCGWindowBounds"] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b), r.height > 300 { return r }
  }
  return nil
}
if let s = NSWorkspace.shared.runningApplications.first(where: { $0.localizedName == "Simulator" }), !s.isActive { s.activate(options: []); usleep(600_000) }
guard let w = window() else { print("no Simulator window"); exit(1) }
if a.count < 2 { print("\(Int(w.width)) \(Int(w.height))"); exit(0) }
func ev(_ t: CGEventType, _ p: CGPoint, _ us: UInt32) { CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: .left)!.post(tap: .cghidEventTap); usleep(us) }
let p = CGPoint(x: w.minX + a[0], y: w.minY + a[1]); var e = p
ev(.mouseMoved, p, 60_000); ev(.leftMouseDown, p, a.count >= 4 ? 150_000 : 70_000)
if a.count >= 4 {
  let n = a.count > 4 ? Int(a[4]) : 40
  for i in 1...n { let f = Double(i) / Double(n); e = CGPoint(x: p.x + (a[2] - a[0]) * f, y: p.y + (a[3] - a[1]) * f); ev(.leftMouseDragged, e, 40_000) }
  usleep(200_000)
}
ev(.leftMouseUp, e, 50_000)
print("\(Int(w.width)) \(Int(w.height))")
