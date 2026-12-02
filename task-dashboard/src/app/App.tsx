import { RouterProvider } from 'react-router'
import { router } from './router'
import { ThemeProvider } from './ThemeProvider'

export default function App() {
  return (
    <ThemeProvider>
      <RouterProvider router={router} />
    </ThemeProvider>
  )
}
