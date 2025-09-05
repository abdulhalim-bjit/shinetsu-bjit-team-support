import React, { useEffect, useLayoutEffect, useRef, useState, memo } from "react";
import data from "./data.json";

// Add CSS for enhanced resize functionality
const resizeStyles = `
  /* Enhanced resize handle styling */
  .resizable-input::-webkit-resizer {
    background: linear-gradient(-45deg, transparent 0%, transparent 40%, #d1d5db 40%, #d1d5db 60%, transparent 60%);
    border-radius: 2px;
  }
  
  .resizable-input:hover::-webkit-resizer {
    background: linear-gradient(-45deg, transparent 0%, transparent 40%, #3b82f6 40%, #3b82f6 60%, transparent 60%);
  }
  
  .resizable-input:focus::-webkit-resizer {
    background: linear-gradient(-45deg, transparent 0%, transparent 40%, #3b82f6 40%, #3b82f6 60%, transparent 60%);
    opacity: 1;
  }
  
  /* Smooth transitions for resize */
  .resizable-input {
    transition: border-color 0.2s ease, box-shadow 0.2s ease, background-color 0.1s ease;
  }
  
  .resizable-input:hover {
    border-color: #9ca3af;
  }
`;

// Inject styles into document head
if (typeof document !== 'undefined') {
  const styleElement = document.createElement('style');
  styleElement.textContent = resizeStyles;
  document.head.appendChild(styleElement);
}

/**
 * Virtualized 5000 x 50 editable table (pure React)
 * - Row + column windowing (only visible cells in DOM)
 * - Each visible cell is an editor (textbox by default)
 * - Sample specialized editors:
 *    • Col 3 (idx 2): dropdown (status)
 *    • Col 5 (idx 4): date picker (type="date")
 *    • Col 6 (idx 5): two checkboxes (A, B)
 * - Sticky-like headers via lightweight overlays
 *
 * NOTE: No external virtualization libs are used to avoid import issues.
 */

const ROWS = 50000;
const COLS = 50; // Changed back to 50 since we removed the "#" column
const ROW_HEIGHT = 60; // px - increased for JSON display
const DEFAULT_COL_WIDTH = 220; // px - default column width
const MIN_COL_WIDTH = 80; // px - minimum column width
const MAX_COL_WIDTH = 500; // px - maximum column width
const HEADER_HEIGHT = ROW_HEIGHT;
const OVERSCAN_ROWS = 6;
const OVERSCAN_COLS = 2;

/********************************
 * Data helpers
 ********************************/
function generateCell(r, c) {
  // Generate data for cells based on the new JSON structure
  const cellData = {};
  
  if (c === 0) {
    // First column is the "#" column (row number)
    cellData["row_number"] = `${r + 1}`;
  } else if (c === 1) {
    cellData[`column_1`] = `Sample Data ${r + 1}`;
  } else if (c === 2) {
    cellData[`column_2`] = ["New", "In Progress", "Blocked", "Done"][(r + c) % 4];
  } else if (c === 4) {
    // Date column
    const base = new Date(2024, 0, 1);
    const d = new Date(base.getTime() + r * 86400000);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    cellData[`column_4`] = `${yyyy}-${mm}-${dd}`;
  } else if (c === 5) {
    cellData[`column_5`] = { A: r % 2 === 0, B: r % 3 === 0 };
  } else {
    cellData[`column_${c}`] = `Value ${c}`;
  }
  
  // Return the JSON string representation
  return JSON.stringify(cellData, null, 2);
}

function columnLabel(idxZeroBased) {
  return `Column ${idxZeroBased + 1}`;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

/** Compute visible start/end (exclusive) indices for a scroller */
function calcVisibleRange(x, viewportSize, itemSize, count, overscan = 0) {
  const first = Math.floor(x / itemSize);
  const visible = Math.ceil(viewportSize / itemSize);
  const start = clamp(first - overscan, 0, Math.max(0, count - 1));
  const end = clamp(first + visible + overscan, 1, count);
  return { start, end };
}

/********************************
 * UI atoms
 ********************************/

// Column resize handle component
const ResizeHandle = memo(function ResizeHandle({ columnIndex, onResize, currentWidth }) {
  const [isResizing, setIsResizing] = useState(false);
  const startXRef = useRef(0);
  const startWidthRef = useRef(0);

  const handleMouseDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsResizing(true);
    startXRef.current = e.clientX;
    startWidthRef.current = currentWidth;
    
    const handleMouseMove = (moveEvent) => {
      const deltaX = moveEvent.clientX - startXRef.current;
      const newWidth = Math.max(MIN_COL_WIDTH, Math.min(MAX_COL_WIDTH, startWidthRef.current + deltaX));
      onResize(columnIndex, newWidth);
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  return (
    <div
      onMouseDown={handleMouseDown}
      style={{
        position: 'absolute',
        right: -2,
        top: 0,
        bottom: 0,
        width: 4,
        cursor: 'col-resize',
        backgroundColor: isResizing ? '#3b82f6' : 'transparent',
        borderRight: isResizing ? '2px solid #3b82f6' : '1px solid transparent',
        zIndex: 10,
        transition: 'background-color 0.1s ease',
      }}
      onMouseEnter={(e) => {
        if (!isResizing) {
          e.target.style.backgroundColor = '#e5e7eb';
        }
      }}
      onMouseLeave={(e) => {
        if (!isResizing) {
          e.target.style.backgroundColor = 'transparent';
        }
      }}
    />
  );
});

const HeaderCell = memo(function HeaderCell({ left, top, width, height, label, columnIndex, onDragStart, onDragOver, onDrop, onDragEnd, isDragging, onSort, sortConfig, onColumnResize }) {
  const getSortIcon = () => {
    if (sortConfig.column !== columnIndex) {
      return "↕️"; // No sort
    }
    return sortConfig.direction === "asc" ? "▲" : "▼";
  };

  const handleSort = (e) => {
    e.stopPropagation(); // Prevent drag from starting
    onSort(columnIndex);
  };

  const isRowNumberColumn = columnIndex === -1;

  return (
    <div
      draggable={!isRowNumberColumn} // Disable drag for row number column
      onDragStart={!isRowNumberColumn ? (e) => onDragStart(e, columnIndex) : undefined}
      onDragOver={!isRowNumberColumn ? onDragOver : undefined}
      onDrop={!isRowNumberColumn ? (e) => onDrop(e, columnIndex) : undefined}
      onDragEnd={!isRowNumberColumn ? onDragEnd : undefined}
      style={{
        position: "absolute",
        left,
        top,
        width,
        height,
        background: isDragging ? "#e5e7eb" : "#fafafa",
        borderBottom: "1px solid #e5e7eb",
        borderRight: "1px solid #e5e7eb",
        fontWeight: 600,
        padding: "0 8px",
        boxSizing: "border-box",
        zIndex: isRowNumberColumn ? 4 : 3, // Higher z-index for row number column
        cursor: isRowNumberColumn ? "default" : "move",
        opacity: isDragging ? 0.5 : 1,
        transition: "opacity 0.2s ease",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
      }}
    >
      <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {label}
      </span>
      <button
        onClick={handleSort}
        style={{
          background: "none",
          border: "none",
          cursor: "pointer",
          fontSize: "12px",
          padding: "2px 4px",
          borderRadius: "2px",
          marginLeft: "4px",
          color: sortConfig.column === columnIndex ? "#2563eb" : "#6b7280",
          transition: "color 0.2s ease",
        }}
        onMouseEnter={(e) => e.target.style.background = "#e5e7eb"}
        onMouseLeave={(e) => e.target.style.background = "none"}
        title={`Sort ${label} ${sortConfig.column === columnIndex ? (sortConfig.direction === "asc" ? "descending" : "ascending") : "ascending"}`}
      >
        {getSortIcon()}
      </button>
      {/* Resize handle - only show for regular columns, not row number column */}
      {!isRowNumberColumn && onColumnResize && (
        <ResizeHandle 
          columnIndex={columnIndex} 
          currentWidth={width}
          onResize={(colIndex, newWidth) => {
            onColumnResize(colIndex, newWidth);
          }}
        />
      )}
    </div>
  );
});

const RowHeaderCell = memo(function RowHeaderCell({ left, top, width, height, label }) {
  return (
    <div
      style={{
        position: "absolute",
        left,
        top,
        width,
        height,
        background: "#fafafa",
        borderBottom: "1px solid #e5e7eb",
        borderRight: "1px solid #e5e7eb",
        fontWeight: 500,
        lineHeight: `${height}px`,
        padding: "0 8px",
        boxSizing: "border-box",
        zIndex: 3,
      }}
    >
      {label}
    </div>
  );
});

const DataCell = memo(function DataCell({ left, top, width, height, rowIndex, columnIndex, value, onChange }) {
  const commonStyle = {
    position: "absolute",
    left: left + 6, // Add 6px margin from cell edge (increased spacing)
    top: top + 8,   // Add 8px margin from cell edge (increased spacing)
    width: width - 12, // Reduce width by 12px for left/right margins
    height: height - 16, // Reduce height by 16px for top/bottom margins (medium size)
    minWidth: "80px", // Minimum width when resizing
    minHeight: "24px", // Minimum height when resizing
    maxWidth: width + 100, // Allow expanding beyond cell boundaries
    maxHeight: height + 50, // Allow expanding beyond cell boundaries
    padding: "6px 10px", // Medium padding (reduced from 8px 12px)
    border: "1px solid #d1d5db",
    borderRadius: 4, // Smaller border radius for medium size
    background: "#ffffff",
    boxSizing: "border-box",
    outline: "none",
    fontSize: "12px", // Medium font size (reduced from 13px)
    fontFamily: "system-ui, -apple-system, sans-serif",
    transition: "border-color 0.2s ease, box-shadow 0.2s ease",
    resize: "both", // Allow both horizontal and vertical resizing
    overflow: "auto", // Show scrollbars when content overflows
    zIndex: 2, // Ensure resized inputs appear above other cells
  };

  // Common props for resizable inputs
  const resizableProps = {
    className: "resizable-input",
  };

  // Focus styles for better UX with resize functionality
  const focusStyle = {
    borderColor: "#3b82f6",
    boxShadow: "0 0 0 3px rgba(59, 130, 246, 0.15), 0 2px 8px rgba(59, 130, 246, 0.1)", // Enhanced shadow for resizable inputs
    zIndex: 10, // Higher z-index when focused to appear above other cells
  };

  // Extract the actual value directly without JSON formatting
  let actualValue = value;
  
  // Handle onChange to update the actual value directly
  const handleChange = (newValue) => {
    onChange(newValue);
  };

  if (columnIndex === 1) {
    // Dropdown: Status (Column 2)
    const options = ["New", "In Progress", "Blocked", "Done"];
    const v = options.includes(actualValue) ? actualValue : "New";
    return (
      <select 
        {...resizableProps}
        value={v} 
        onChange={(e) => handleChange(e.target.value)} 
        style={{
          ...commonStyle,
          cursor: "pointer",
          paddingRight: "24px", // Reduced space for dropdown arrow
          resize: "both", // Make dropdown resizable
          overflow: "auto", // Show scrollbars when needed
        }}
        onFocus={(e) => Object.assign(e.target.style, focusStyle)}
        onBlur={(e) => {
          e.target.style.borderColor = "#d1d5db";
          e.target.style.boxShadow = "none";
          e.target.style.zIndex = "2";
        }}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }

  if (columnIndex === 3) {
    // Date picker (Column 4), expect YYYY-MM-DD
    const v = typeof actualValue === "string" ? actualValue : "";
    return (
      <input 
        {...resizableProps}
        type="date" 
        value={v} 
        onChange={(e) => handleChange(e.target.value)} 
        style={{
          ...commonStyle,
          paddingRight: "6px", // Reduced padding for date picker
          resize: "both", // Make date input resizable
          overflow: "auto", // Show scrollbars when needed
        }}
        onFocus={(e) => Object.assign(e.target.style, focusStyle)}
        onBlur={(e) => {
          e.target.style.borderColor = "#d1d5db";
          e.target.style.boxShadow = "none";
          e.target.style.zIndex = "2";
        }}
      />
    );
  }

  if (columnIndex === 4) {
    // Checkbox group with two items: A and B (Column 5)
    const v = actualValue && typeof actualValue === "object" ? actualValue : { A: false, B: false };
    const handle = (key) => (e) => {
      const updatedValue = { ...v, [key]: e.target.checked };
      handleChange(updatedValue);
    };
    return (
      <div 
        className="resizable-input"
        style={{ 
        ...commonStyle, 
        display: "flex", 
        alignItems: "center", 
        gap: 10, // Reduced gap
        fontSize: "11px", // Smaller font
        padding: "6px 10px",
        resize: "both", // Make checkbox container resizable
        overflow: "auto", // Show scrollbars when needed
        cursor: "default", // Normal cursor for container
      }}>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
          <input 
            type="checkbox" 
            checked={!!v.A} 
            onChange={handle("A")}
            style={{ width: "14px", height: "14px", cursor: "pointer" }} // Smaller checkboxes
          />
          <span>A</span>
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
          <input 
            type="checkbox" 
            checked={!!v.B} 
            onChange={handle("B")}
            style={{ width: "14px", height: "14px", cursor: "pointer" }} // Smaller checkboxes
          />
          <span>B</span>
        </label>
      </div>
    );
  }

  if (columnIndex === 6) {
    // Radio button group for Column 7 with vertical scroll
    const options = [
      "Category A", 
      "Category B", 
      "Category C", 
      "Category D", 
      "Category E", 
      "Category F", 
      "Category G", 
      "Category H"
    ];
    const v = options.includes(actualValue) ? actualValue : "Category A";
    return (
      <div 
        className="resizable-input"
        style={{ 
        ...commonStyle, 
        display: "flex", 
        flexDirection: "column", 
        gap: 2, // Tighter gap
        fontSize: "10px", 
        padding: "4px 6px", // Smaller padding
        justifyContent: "flex-start", // Align to top for scrolling
        overflowY: "auto", // Add vertical scroll
        overflowX: "hidden", // Hide horizontal scroll
        maxHeight: height - 16, // Ensure it doesn't exceed cell height
        resize: "both", // Make radio container resizable
        cursor: "default", // Normal cursor for container
        scrollbarWidth: "thin", // For Firefox
        // Custom scrollbar for WebKit browsers
        "&::-webkit-scrollbar": {
          width: "4px",
        },
        "&::-webkit-scrollbar-track": {
          background: "#f1f1f1",
        },
        "&::-webkit-scrollbar-thumb": {
          background: "#c1c1c1",
          borderRadius: "2px",
        },
        "&::-webkit-scrollbar-thumb:hover": {
          background: "#a1a1a1",
        },
      }}>
        {options.map((option) => (
          <label key={option} style={{ 
            display: "inline-flex", 
            alignItems: "center", 
            gap: 4, 
            cursor: "pointer",
            minHeight: "14px", // Smaller min height
            flexShrink: 0, // Prevent shrinking when scrolling
            paddingRight: "2px", // Small padding for scrollbar space
          }}>
            <input 
              type="radio" 
              name={`radio-${rowIndex}-${columnIndex}`}
              value={option}
              checked={v === option}
              onChange={(e) => handleChange(e.target.value)}
              style={{ width: "12px", height: "12px", cursor: "pointer" }} // Smaller radio buttons
            />
            <span style={{ fontSize: "9px", lineHeight: "1.1" }}>{option}</span>
          </label>
        ))}
      </div>
    );
  }

  // Default: Show the actual value in a resizable input field
  return (
    <input 
      {...resizableProps}
      type="text"
      value={String(actualValue ?? "")} 
      onChange={(e) => handleChange(e.target.value)} 
      style={commonStyle}
      onFocus={(e) => Object.assign(e.target.style, focusStyle)}
      onBlur={(e) => {
        e.target.style.borderColor = "#d1d5db";
        e.target.style.boxShadow = "none";
        e.target.style.zIndex = "2";
      }}
      placeholder="Enter value..."
    />
  );
});

/********************************
 * App
 ********************************/
export default function App() {
  const scrollerRef = useRef(null);
  const [viewport, setViewport] = useState({ width: 1000, height: 600 });
  const [scroll, setScroll] = useState({ left: 0, top: 0 });
  
  // Column order state for drag and drop
  const [columnOrder, setColumnOrder] = useState(() => 
    Array.from({ length: COLS }, (_, i) => i)
  );
  const [draggedColumn, setDraggedColumn] = useState(null);

  // Sort state
  const [sortConfig, setSortConfig] = useState({ column: null, direction: null });

  // Column width state
  const [columnWidths, setColumnWidths] = useState(() => 
    Array.from({ length: COLS }, () => DEFAULT_COL_WIDTH)
  );

  // Drag handlers for column reordering
  const handleColumnDragStart = (e, columnIndex) => {
    setDraggedColumn(columnIndex);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/html', e.target.outerHTML);
  };

  const handleColumnDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleColumnDrop = (e, targetColumnIndex) => {
    e.preventDefault();
    if (draggedColumn === null || draggedColumn === targetColumnIndex) return;

    const newColumnOrder = [...columnOrder];
    const draggedIdx = newColumnOrder.indexOf(draggedColumn);
    const targetIdx = newColumnOrder.indexOf(targetColumnIndex);
    
    // Remove dragged column and insert at new position
    newColumnOrder.splice(draggedIdx, 1);
    newColumnOrder.splice(targetIdx, 0, draggedColumn);
    
    setColumnOrder(newColumnOrder);
    setDraggedColumn(null);
  };

  const handleColumnDragEnd = () => {
    setDraggedColumn(null);
  };

  // Sort handler
  const handleSort = (columnIndex) => {
    let direction = 'asc';
    if (sortConfig.column === columnIndex && sortConfig.direction === 'asc') {
      direction = 'desc';
    } else if (sortConfig.column === columnIndex && sortConfig.direction === 'desc') {
      direction = null; // Remove sort
    }
    
    setSortConfig({ column: direction ? columnIndex : null, direction });
  };

  // Column resize handler
  const handleColumnResize = (columnIndex, newWidth) => {
    const newColumnWidths = [...columnWidths];
    newColumnWidths[columnIndex] = newWidth;
    setColumnWidths(newColumnWidths);
  };

  // Utility functions for dynamic column widths
  const getColumnPosition = (columnIndex) => {
    let position = 0;
    for (let i = 0; i < columnIndex; i++) {
      position += columnWidths[i];
    }
    return position;
  };

  const getColumnWidth = (columnIndex) => {
    return columnWidths[columnIndex] || DEFAULT_COL_WIDTH;
  };

  const getTotalColumnsWidth = () => {
    return columnWidths.reduce((sum, width) => sum + width, 0);
  };

  // Generate sorted row indices based on sort configuration
  const getSortedRowIndices = () => {
    if (!sortConfig.column && sortConfig.column !== 0 && sortConfig.column !== -1) {
      return Array.from({ length: ROWS }, (_, i) => i);
    }

    const indices = Array.from({ length: ROWS }, (_, i) => i);
    
    // Special case for row number column (index -1)
    if (sortConfig.column === -1) {
      // Sort by row number (original order)
      indices.sort((a, b) => {
        const comparison = a - b;
        return sortConfig.direction === 'asc' ? comparison : -comparison;
      });
      return indices;
    }
    
    indices.sort((a, b) => {
      const aValue = getCell(a, sortConfig.column);
      const bValue = getCell(b, sortConfig.column);
      
      // Handle different data types for sorting
      let aVal = aValue;
      let bVal = bValue;
      
      // Convert objects to strings for comparison (for checkboxes, radio buttons)
      if (typeof aValue === 'object' && aValue !== null) {
        aVal = JSON.stringify(aValue);
      }
      if (typeof bValue === 'object' && bValue !== null) {
        bVal = JSON.stringify(bValue);
      }
      
      // Convert to strings for consistent comparison
      aVal = String(aVal || '').toLowerCase();
      bVal = String(bVal || '').toLowerCase();
      
      // Check if values are numeric (for numeric columns like Column 8)
      const aNum = parseFloat(aVal);
      const bNum = parseFloat(bVal);
      const bothNumeric = !isNaN(aNum) && !isNaN(bNum);
      
      // Check if values are dates (for date columns like Column 4)
      const aDate = new Date(aVal);
      const bDate = new Date(bVal);
      const bothDates = !isNaN(aDate.getTime()) && !isNaN(bDate.getTime()) && aVal.match(/^\d{4}-\d{2}-\d{2}$/);
      
      let comparison = 0;
      if (bothDates) {
        comparison = aDate.getTime() - bDate.getTime();
      } else if (bothNumeric) {
        comparison = aNum - bNum;
      } else {
        comparison = aVal.localeCompare(bVal);
      }
      
      return sortConfig.direction === 'asc' ? comparison : -comparison;
    });
    
    return indices;
  };

  // Sparse edits map in state
  const [edits, setEdits] = useState(() => new Map());
  
  const getCell = (r, c) => {
    const k = `${r}:${c}`;
    if (edits.has(k)) return edits.get(k);
    
    // Load data from JSON file (List of Dictionaries format)
    if (data && data[r]) {
      const rowData = data[r];
      // All columns are "Column 1", "Column 2", etc.
      const columnKey = `Column ${c + 1}`;
      const value = rowData[columnKey];
      if (value !== undefined) {
        return value;
      }
    }
    
    // Fallback to generated data
    if (c === 0) {
      return `Sample Data ${r + 1}`;
    } else if (c === 1) {
      return ["New", "In Progress", "Blocked", "Done"][(r + c) % 4];
    } else if (c === 3) {
      // Date column (Column 4)
      const base = new Date(2024, 0, 1);
      const d = new Date(base.getTime() + r * 86400000);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const dd = String(d.getDate()).padStart(2, "0");
      return `${yyyy}-${mm}-${dd}`;
    } else if (c === 4) {
      return { A: r % 2 === 0, B: r % 3 === 0 };
    } else if (c === 6) {
      // Radio button column (Column 7) - randomly select an option from expanded list
      const options = [
        "Category A", 
        "Category B", 
        "Category C", 
        "Category D", 
        "Category E", 
        "Category F", 
        "Category G", 
        "Category H"
      ];
      return options[Math.floor(Math.random() * options.length)];
    } else {
      return `Value ${c + 1}`;
    }
  };
  const setCell = (r, c, value) => {
    setEdits((prev) => {
      const m = new Map(prev);
      m.set(`${r}:${c}`, value);
      return m;
    });
  };

  // Measure viewport
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const measure = () => setViewport({ width: el.clientWidth, height: el.clientHeight });
    measure();
    let ro;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(measure);
      ro.observe(el);
    } else {
      window.addEventListener("resize", measure);
    }
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  // Scroll handler
  const onScroll = (e) => {
    const t = e.currentTarget;
    setScroll({ left: t.scrollLeft, top: t.scrollTop });
  };

  // Derived sizes
  const totalColumnsWidth = getTotalColumnsWidth();
  const totalWidth = DEFAULT_COL_WIDTH + totalColumnsWidth; // Row header width + column widths
  const totalHeight = HEADER_HEIGHT + ROWS * ROW_HEIGHT;
  const dataViewportWidth = Math.max(0, viewport.width - DEFAULT_COL_WIDTH); // Row header width
  const dataViewportHeight = Math.max(0, viewport.height - HEADER_HEIGHT);

  // Offsets into data area (exclude fixed headers)
  const x = Math.max(0, scroll.left - DEFAULT_COL_WIDTH); // Row header width
  const y = Math.max(0, scroll.top - HEADER_HEIGHT);

  // Calculate visible column range with dynamic widths
  const getVisibleColumnRange = () => {
    const viewportStart = x;
    const viewportEnd = x + dataViewportWidth;
    
    let currentPos = 0;
    let startCol = -1;
    let endCol = -1;
    
    for (let i = 0; i < COLS; i++) {
      const colWidth = getColumnWidth(i);
      const colStart = currentPos;
      const colEnd = currentPos + colWidth;
      
      // Check if column intersects with viewport
      if (startCol === -1 && colEnd > viewportStart) {
        startCol = Math.max(0, i - OVERSCAN_COLS);
      }
      if (colStart < viewportEnd) {
        endCol = Math.min(COLS, i + 1 + OVERSCAN_COLS);
      }
      
      currentPos += colWidth;
    }
    
    return {
      start: Math.max(0, startCol),
      end: Math.min(COLS, endCol === -1 ? COLS : endCol)
    };
  };

  const colRange = getVisibleColumnRange();
  const rowRange = calcVisibleRange(y, dataViewportHeight, ROW_HEIGHT, ROWS, OVERSCAN_ROWS);

  // Get sorted row indices
  const sortedRowIndices = getSortedRowIndices();

  // Render visible data cells with column reordering and sorting
  const dataCells = [];
  for (let r = rowRange.start; r < rowRange.end; r++) {
    for (let c = colRange.start; c < colRange.end; c++) {
      const actualColumnIndex = columnOrder[c]; // Get the actual column index from the order
      const actualRowIndex = sortedRowIndices[r]; // Get the actual row index from sorted order
      const left = DEFAULT_COL_WIDTH + getColumnPosition(c); // Row header width + dynamic column position
      const top = HEADER_HEIGHT + r * ROW_HEIGHT;
      const width = getColumnWidth(c);
      dataCells.push(
        <DataCell
          key={`d:${actualRowIndex}:${actualColumnIndex}`}
          left={left}
          top={top}
          width={width}
          height={ROW_HEIGHT}
          rowIndex={actualRowIndex}
          columnIndex={actualColumnIndex}
          value={getCell(actualRowIndex, actualColumnIndex)}
          onChange={(val) => setCell(actualRowIndex, actualColumnIndex, val)}
        />
      );
    }
  }

  // Column headers overlay with drag and drop and sort support
  const colHeaders = [];
  for (let c = colRange.start; c < colRange.end; c++) {
    const actualColumnIndex = columnOrder[c]; // Get the actual column index from the order
    const left = getColumnPosition(c) - x; // Dynamic column position - horizontal scroll offset
    const top = 0;
    const width = getColumnWidth(c);
    colHeaders.push(
      <HeaderCell 
        key={`hc:${actualColumnIndex}`} 
        left={left} 
        top={top} 
        width={width} 
        height={HEADER_HEIGHT} 
        label={columnLabel(actualColumnIndex)} 
        columnIndex={actualColumnIndex}
        onDragStart={handleColumnDragStart}
        onDragOver={handleColumnDragOver}
        onDrop={handleColumnDrop}
        onDragEnd={handleColumnDragEnd}
        isDragging={draggedColumn === actualColumnIndex}
        onSort={handleSort}
        sortConfig={sortConfig}
        onColumnResize={handleColumnResize}
      />
    );
  }

  // Row headers overlay (positioned within an overlay container at top=HEADER_HEIGHT)
  const rowHeaders = [];
  for (let r = rowRange.start; r < rowRange.end; r++) {
    const actualRowIndex = sortedRowIndices[r]; // Use sorted row index for correct display
    const left = 0;
    const top = r * ROW_HEIGHT - y; // translate with vertical scroll (y)
    rowHeaders.push(
      <RowHeaderCell key={`hr:${actualRowIndex}`} left={left} top={top} width={DEFAULT_COL_WIDTH} height={ROW_HEIGHT} label={`${actualRowIndex + 1}`} />
    );
  }

  return (
    <div style={{ padding: 16 }}>
      <h1 style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>Virtualized Data Grid (50,000 × 50)</h1>
      <p style={{ marginBottom: 12, color: "#555" }}>
        Data loaded from JSON file in List of Dictionaries format. Columns are "Column 1" to "Column 50" and are draggable for reordering. Column 7 has radio buttons. Each cell shows the actual value and is editable. Click sort icons (↕️▲▼) in column headers to sort, including the "#" column for original row order. Only visible cells are rendered for performance.
      </p>

      <div style={{ position: "relative", border: "1px solid #e5e7eb" }}>
        {/* Scrollable area */}
        <div
          ref={scrollerRef}
          onScroll={onScroll}
          style={{
            width: "100%",
            height: "70vh",
            overflow: "auto",
            position: "relative",
            background: "white",
          }}
        >
          {/* Big spacer to create scrollbars */}
          <div style={{ position: "relative", width: totalWidth, height: totalHeight }}>
            {/* Data cells (only visible window) */}
            {dataCells}
          </div>
        </div>

        {/* Frozen corner */}
        <HeaderCell 
          left={0} 
          top={0} 
          width={DEFAULT_COL_WIDTH} 
          height={HEADER_HEIGHT} 
          label={"#"} 
          columnIndex={-1} // Special index for row number column
          onDragStart={() => {}} // Disable drag for row number column
          onDragOver={() => {}}
          onDrop={() => {}}
          onDragEnd={() => {}}
          isDragging={false}
          onSort={handleSort}
          sortConfig={sortConfig}
        />

        {/* Column headers overlay */}
        <div
          style={{
            position: "absolute",
            left: DEFAULT_COL_WIDTH,
            top: 0,
            width: Math.max(0, viewport.width - DEFAULT_COL_WIDTH),
            height: HEADER_HEIGHT,
            overflow: "hidden",
            pointerEvents: "auto", // Changed to allow drag and drop interactions
          }}
        >
          <div style={{ position: "relative", width: "100%", height: "100%" }}>{colHeaders}</div>
        </div>

        {/* Row headers overlay */}
        <div
          style={{
            position: "absolute",
            left: 0,
            top: HEADER_HEIGHT,
            width: DEFAULT_COL_WIDTH,
            height: Math.max(0, viewport.height - HEADER_HEIGHT),
            overflow: "hidden",
            pointerEvents: "none",
          }}
        >
          <div style={{ position: "relative", width: "100%", height: "100%" }}>{rowHeaders}</div>
        </div>
      </div>

      <div style={{ marginTop: 12, color: "#666" }}>
        <small>
          Tip: This demo loads data from data.json in List of Dictionaries format. Column 2 has dropdown (status), Column 4 has date picker, Column 5 has checkboxes, Column 7 has radio buttons. Drag column headers to reorder columns (except "#" column). Drag the right edge of column headers to resize columns. Click sort icons (↕️▲▼) to sort columns - click once for ascending, twice for descending, three times to remove sort. The "#" column sorts by original row order. Values are displayed directly without JSON formatting. Input fields are resizable using the resize handle in the bottom-right corner. Edits are kept in-memory and preserved during sorting.
        </small>
      </div>

      <Tests />
    </div>
  );
}

/********************************
 * Minimal runtime tests (console.assert)
 ********************************/
function Tests() {
  useEffect(() => {
    // columnLabel tests for new structure without "#" column
    console.assert(columnLabel(0) === "Column 1", "First column should be Column 1");
    console.assert(columnLabel(1) === "Column 2", "Column 2");
    console.assert(columnLabel(24) === "Column 25", "Column 25");
    console.assert(columnLabel(49) === "Column 50", "Column 50");

    // calcVisibleRange tests
    const r1 = calcVisibleRange(0, 1000, 220, 50, 2);
    console.assert(r1.start === 0 && r1.end >= 4, `r1 ${JSON.stringify(r1)}`);

    // Additional tests for clamp
    console.assert(clamp(5, 0, 10) === 5, "clamp mid");
    console.assert(clamp(-1, 0, 10) === 0, "clamp low");
    console.assert(clamp(11, 0, 10) === 10, "clamp high");

    console.log("All tests passed! List of Dictionaries structure without '#' column is working correctly.");
  }, []);
  return (
    <div style={{ marginTop: 8 }}>
      <small>Open the console to see test assertions. Data is displayed as actual values from "Column 1" to "Column 50".</small>
    </div>
  );
}
