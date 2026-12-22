import Cocoa
let a = CommandLine.arguments, l = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
for w in l { print(w["kCGWindowOwnerName"] ?? "", w["kCGWindowBounds"] ?? "") }
guard let w = l.first(where: { ($0["kCGWindowOwnerName"] as? String) == "Simulator" && (($0["kCGWindowBounds"] as! [String: Any])["Height"] as! Double) > 300 }) else { print("no window"); exit(1) }
let b = w["kCGWindowBounds"] as! [String: Any], x = b["X"] as! Double, y = b["Y"] as! Double, W = b["Width"] as! Double, H = b["Height"] as! Double
func at(_ i: Int) -> CGPoint { CGPoint(x: x + W * Double(a[i])!, y: y + H * Double(a[i + 1])!) }
func ev(_ t: CGEventType, _ p: CGPoint) { CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: .left)!.post(tap: .cghidEventTap); usleep(30000) }
let p = at(1); ev(.mouseMoved, p); ev(.leftMouseDown, p); usleep(80000)
var e = p; if a.count > 3 { let q = at(3); for i in 1...30 { e = CGPoint(x: p.x + (q.x - p.x) * Double(i) / 30, y: p.y + (q.y - p.y) * Double(i) / 30); ev(.leftMouseDragged, e) } }
ev(.leftMouseUp, e); print("trusted", AXIsProcessTrusted(), "from", p, "to", e)
